'use strict';

/**
 * Fill in missing coordinates from suburb + state + postcode.
 *
 *   npm run geocode                       # offline, bundled centroid list only
 *   npm run geocode -- --dry-run          # report what would change, save nothing
 *   npm run geocode -- --online           # opt-in fallback, max 1 request/second
 *
 * The bundled list (src/data/au-locations.csv) is derived from the free
 * community "Australian Post Codes" dataset. No paid API is used. Rows that
 * already have coordinates are NEVER moved, and a row that only gets a
 * suburb-level centroid is marked "approximate location".
 */
const { openDatabase } = require('../src/db');
const { loadAuLocations, approxCoord } = require('../src/lib/auLocations');

const MIN_REQUEST_GAP_MS = 1000; // never more than one online lookup per second
const ONLINE_UA = 'KindnessNearMe/1.0 (https://kindnessnearme.org; geocode-missing)';

function parseArgs(argv) {
  const args = { dryRun: false, online: false, limit: 0, file: null };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--dry-run' || arg === '--dryrun') args.dryRun = true;
    else if (arg === '--online') args.online = true;
    else if (arg === '--limit') { args.limit = Number(argv[i + 1]) || 0; i += 1; }
    else if (arg === '--file') { args.file = argv[i + 1] || null; i += 1; }
  }
  return args;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Opt-in online fallback for rows the bundled list cannot place. */
async function onlineLookup(place) {
  const query = [place.suburb, place.state, place.postcode, 'Australia'].filter(Boolean).join(', ');
  if (!query) return null;
  const url = 'https://nominatim.openstreetmap.org/search?format=json&limit=1&q=' +
    encodeURIComponent(query);
  const res = await fetch(url, { headers: { 'User-Agent': ONLINE_UA } });
  if (!res.ok) return null;
  const data = await res.json();
  if (!Array.isArray(data) || data.length === 0) return null;
  const lat = Number(data[0].lat);
  const lng = Number(data[0].lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  return { lat, lng, match: 'online' };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const lookup = loadAuLocations(args.file);
  console.log(`Loaded ${lookup.rows} bundled AU centroids.`);

  const db = openDatabase();
  let rows = db.prepare(
    'SELECT id, name, suburb, state, postcode FROM listings ' +
    "WHERE (lat IS NULL OR lng IS NULL) AND (suburb IS NOT NULL OR postcode IS NOT NULL) " +
    'ORDER BY id'
  ).all();
  if (args.limit > 0) rows = rows.slice(0, args.limit);

  const update = db.prepare(
    "UPDATE listings SET lat = @lat, lng = @lng, location_accuracy = 'approximate' " +
    'WHERE id = @id AND (lat IS NULL OR lng IS NULL)'
  );

  let geocoded = 0;
  let online = 0;
  let notFound = 0;
  const preview = [];
  let lastRequest = 0;

  for (const row of rows) {
    let hit = approxCoord(lookup, row);
    if (!hit && args.online) {
      const wait = MIN_REQUEST_GAP_MS - (Date.now() - lastRequest);
      if (wait > 0) await sleep(wait);
      lastRequest = Date.now();
      try {
        hit = await onlineLookup(row);
      } catch (error) {
        console.error(`  online lookup failed for #${row.id}: ${error.message}`);
      }
      if (hit) online += 1;
    }

    if (!hit) {
      notFound += 1;
      continue;
    }

    geocoded += 1;
    if (preview.length < 10) {
      preview.push(`#${row.id} ${row.name} -> ${hit.lat.toFixed(4)}, ${hit.lng.toFixed(4)} (${hit.match})`);
    }
    if (!args.dryRun) update.run({ id: row.id, lat: hit.lat, lng: hit.lng });
  }

  db.close();

  const mode = args.dryRun ? 'DRY RUN (nothing saved)' : 'GEOCODE';
  console.log(`\n${mode}`);
  console.log(`  rows missing coordinates : ${rows.length}`);
  console.log(`  geocoded (approximate)   : ${geocoded}${online ? ` (${online} online)` : ''}`);
  console.log(`  still without a match    : ${notFound}`);
  if (preview.length) {
    console.log('  examples:');
    for (const line of preview) console.log(`    ${line}`);
  }
  console.log('');
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

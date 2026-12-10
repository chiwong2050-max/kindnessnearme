'use strict';

/**
 * Import places from a local OpenStreetMap extract.
 *
 *   OSM_EXTRACT=data/victoria.geojson npm run import:osm
 *   npm run import:osm -- data/victoria.osm --dry-run
 *
 * Reads the path from the OSM_EXTRACT environment variable (or the first
 * argument). Supported: GeoJSON (.json/.geojson) and OSM XML (.osm/.xml).
 * A .pbf extract is accepted when the `osmium` command line tool is installed
 * (it is used to convert the extract to GeoJSON in a temp file first).
 *
 * Tags kept: amenity=community_centre, social_facility=food_bank,
 * shop=charity / shop=second_hand with charity, amenity=social_facility, and
 * neighbourhood houses. Every row keeps the ODbL licence and OpenStreetMap
 * credit. Inserts new rows, updates unclaimed rows by source+source_id, never
 * touches claimed rows and never deletes anything.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const { openDatabase } = require('../src/db');
const { importRecords } = require('../src/lib/import');

const LICENCE = 'Open Data Commons Open Database License (ODbL) 1.0';
const CREDIT = '\u00A9 OpenStreetMap contributors';

function parseArgs(argv) {
  const args = { file: process.env.OSM_EXTRACT || null, dryRun: false, limit: 0 };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--dry-run' || arg === '--dryrun') args.dryRun = true;
    else if (arg === '--limit') { args.limit = Number(argv[i + 1]) || 0; i += 1; }
    else if (!args.file) args.file = arg;
  }
  return args;
}

/** Which of our place types does this OSM element match? */
function classify(tags) {
  if (!tags) return null;
  const name = String(tags.name || '');
  if (/neighbourhood house/i.test(name)) return 'neighbourhood_house';
  if (tags.amenity === 'community_centre') return 'community_centre';
  if (tags.social_facility === 'food_bank' ||
      tags.social_facility === 'soup_kitchen' ||
      tags.social_facility === 'community_fridge') return 'food_bank';
  if (tags.amenity === 'social_facility') return 'charity';
  if (tags.shop === 'charity') return 'op_shop';
  if (tags.shop === 'second_hand' && /charity/i.test(`${tags.second_hand || ''} ${name}`)) return 'op_shop';
  return null;
}

function geometryPoint(geometry) {
  if (!geometry) return null;
  const { type, coordinates } = geometry;
  if (type === 'Point' && Array.isArray(coordinates)) {
    return { lng: Number(coordinates[0]), lat: Number(coordinates[1]) };
  }
  const points = [];
  const walk = (node) => {
    if (!Array.isArray(node)) return;
    if (typeof node[0] === 'number' && typeof node[1] === 'number') {
      points.push(node);
      return;
    }
    node.forEach(walk);
  };
  walk(coordinates);
  if (points.length === 0) return null;
  const sum = points.reduce((acc, p) => ({ lng: acc.lng + Number(p[0]), lat: acc.lat + Number(p[1]) }), { lng: 0, lat: 0 });
  return { lng: sum.lng / points.length, lat: sum.lat / points.length };
}

function featureToElement(feature) {
  const props = feature.properties || {};
  let tags = props.tags && typeof props.tags === 'object' ? { ...props.tags } : { ...props };
  delete tags.tags;
  const coordinate = geometryPoint(feature.geometry);
  if (!coordinate || !Number.isFinite(coordinate.lat) || !Number.isFinite(coordinate.lng)) return null;

  const rawId = String(props['@id'] || props.id || feature.id || '');
  let osmType = String(props['@type'] || 'node');
  let osmId = rawId;
  const match = /^(node|way|relation)\/(\d+)$/.exec(rawId);
  if (match) { osmType = match[1]; osmId = match[2]; }
  return { osmType, osmId, tags, lat: coordinate.lat, lng: coordinate.lng };
}

function loadGeoJson(text) {
  const parsed = JSON.parse(text);
  const features = Array.isArray(parsed) ? parsed
    : (parsed.type === 'FeatureCollection' ? parsed.features : (parsed.features || []));
  return features.map(featureToElement).filter(Boolean);
}

function attr(tag, name) {
  const match = new RegExp(`${name}="([^"]*)"`).exec(tag);
  return match ? match[1] : '';
}

function collectTags(body) {
  const tags = {};
  const re = /<tag\b([^>]*)\/?>/g;
  let match;
  while ((match = re.exec(body)) !== null) {
    const key = attr(match[1], 'k');
    const value = attr(match[1], 'v');
    if (key) tags[key] = value;
  }
  return tags;
}

function loadOsmXml(text) {
  const nodeCoords = new Map();
  const nodeStartRe = /<node\b([^>]*)>/g;
  let match;
  while ((match = nodeStartRe.exec(text)) !== null) {
    const id = attr(match[1], 'id');
    const lat = Number(attr(match[1], 'lat'));
    const lng = Number(attr(match[1], 'lon'));
    if (id && Number.isFinite(lat) && Number.isFinite(lng)) nodeCoords.set(id, { lat, lng });
  }

  const elements = [];

  const nodeRe = /<node\b([^>]*)>([\s\S]*?)<\/node>/g;
  while ((match = nodeRe.exec(text)) !== null) {
    const id = attr(match[1], 'id');
    const lat = Number(attr(match[1], 'lat'));
    const lng = Number(attr(match[1], 'lon'));
    if (!id || !Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    elements.push({ osmType: 'node', osmId: id, tags: collectTags(match[2]), lat, lng });
  }

  const wayRe = /<way\b([^>]*)>([\s\S]*?)<\/way>/g;
  while ((match = wayRe.exec(text)) !== null) {
    const id = attr(match[1], 'id');
    const refs = [];
    const refRe = /<nd\b([^>]*)\/?>/g;
    let ref;
    while ((ref = refRe.exec(match[2])) !== null) {
      const nodeId = attr(ref[1], 'ref');
      if (nodeCoords.has(nodeId)) refs.push(nodeCoords.get(nodeId));
    }
    if (!id || refs.length === 0) continue;
    const centroid = refs.reduce((acc, p) => ({ lat: acc.lat + p.lat, lng: acc.lng + p.lng }), { lat: 0, lng: 0 });
    elements.push({
      osmType: 'way',
      osmId: id,
      tags: collectTags(match[2]),
      lat: centroid.lat / refs.length,
      lng: centroid.lng / refs.length,
    });
  }

  return elements;
}

/** Convert a .pbf extract to GeoJSON with osmium, if it is installed. */
function loadPbf(file) {
  const dest = path.join(os.tmpdir(), `kindnessnearme-osm-${Date.now()}.geojson`);
  try {
    execFileSync('osmium', ['cat', file, '-f', 'geojson', '-o', dest], { stdio: 'inherit' });
  } catch (error) {
    throw new Error(
      'Could not read the .pbf extract. Install the "osmium" tool (osmium-tool) so the ' +
      'import can convert it, or export a GeoJSON extract instead. ' +
      `Underlying error: ${error.message}`
    );
  }
  try {
    return loadGeoJson(fs.readFileSync(dest, 'utf8'));
  } finally {
    fs.rmSync(dest, { force: true });
  }
}

function loadElements(file) {
  const extension = path.extname(file).toLowerCase();
  if (extension === '.pbf') return loadPbf(file);
  const text = fs.readFileSync(file, 'utf8');
  if (extension === '.json' || extension === '.geojson') return loadGeoJson(text);
  if (extension === '.osm' || extension === '.xml') return loadOsmXml(text);
  // Fall back on the content itself.
  return text.trimStart().startsWith('{') || text.trimStart().startsWith('[')
    ? loadGeoJson(text)
    : loadOsmXml(text);
}

function buildRecords(elements, args) {
  const records = [];
  for (const element of elements) {
    const type = classify(element.tags);
    if (!type) continue;
    const name = String(element.tags.name || '').trim();
    if (!name) continue;

    const tags = element.tags;
    const address = [tags['addr:housenumber'], tags['addr:street']].filter(Boolean).join(' ');
    const suburb = tags['addr:suburb'] || tags['addr:city'] || '';
    records.push({
      name,
      type,
      description: String(tags.description || '').trim(),
      address,
      suburb,
      state: String(tags['addr:state'] || '').trim(),
      postcode: String(tags['addr:postcode'] || '').trim(),
      country: 'AU',
      lat: element.lat,
      lng: element.lng,
      opening_hours: String(tags.opening_hours || '').trim(),
      phone: String(tags.phone || tags['contact:phone'] || '').trim(),
      website: String(tags.website || tags['contact:website'] || '').trim(),
      source: 'OpenStreetMap',
      source_url: `https://www.openstreetmap.org/${element.osmType}/${element.osmId}`,
      source_id: `osm-${element.osmType}-${element.osmId}`,
      licence: LICENCE,
      credit: CREDIT,
    });
  }
  return args.limit > 0 ? records.slice(0, args.limit) : records;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.file || !fs.existsSync(args.file)) {
    console.error('Set OSM_EXTRACT (or pass a path) to a local .pbf, .osm or .geojson extract.');
    process.exitCode = 1;
    return;
  }

  const elements = loadElements(args.file);
  const records = buildRecords(elements, args);

  const db = openDatabase();
  const report = importRecords(db, records, { dryRun: args.dryRun, trusted: true });
  db.close();

  console.log(`\n${report.dryRun ? 'DRY RUN (nothing saved)' : 'IMPORT'}: ${args.file} (OpenStreetMap)`);
  console.log(`  OSM elements read : ${elements.length}`);
  console.log(`  kept as listings  : ${records.length}`);
  console.log(`  created           : ${report.created}`);
  console.log(`  updated           : ${report.updated}`);
  console.log(`  unchanged         : ${report.unchanged}`);
  console.log(`  skipped           : ${report.skipped}`);
  console.log('');
}

main();

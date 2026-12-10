'use strict';

/**
 * Import places from a local OpenStreetMap extract.
 *
 *   OSM_EXTRACT=data/victoria.osm.pbf npm run import:osm
 *   npm run import:osm -- data/victoria.geojsonseq --dry-run
 *
 * Reads the path from the OSM_EXTRACT environment variable (or the first
 * argument). Supported formats:
 *   - .geojsonseq / .geojsonl / .ndjson : one GeoJSON Feature per line
 *   - .geojson / .json                  : a GeoJSON FeatureCollection
 *   - .osm / .xml                       : raw OSM XML
 *   - .pbf                              : converted with
 *       `osmium export -f geojsonseq --add-unique-id=type_id`
 *     and streamed line by line. osmium-tool must be installed: newer osmium
 *     has no "cat -f geojson", so "osmium export" is used instead.
 *
 * Only kindness places inside the configured state (IMPORT_STATE, default VIC)
 * are kept. Rows are written with source "openstreetmap" and source_id
 * "node/123" / "way/123" / "relation/123" - the same format as the existing
 * live rows - so a weekly refresh re-identifies them instead of duplicating.
 *
 * Imports insert new rows, update unclaimed rows from the same source+source_id,
 * never change source/source_id or coordinates that are already set, never touch
 * claimed rows and never delete anything.
 */
const fs = require('fs');
const path = require('path');
const readline = require('readline');
const { spawn } = require('child_process');

const { openDatabase } = require('../src/db');
const { importRecords } = require('../src/lib/import');

const SOURCE = 'openstreetmap';
const LICENCE = 'Open Data Commons Open Database License (ODbL) 1.0';
const DEFAULT_STATE = (process.env.IMPORT_STATE || 'VIC').toUpperCase();

/**
 * On an existing row these fields may be refreshed from OSM. Everything else is
 * only ever filled in when it is empty, and source/source_id/coordinates are
 * never touched at all (see src/lib/import.js).
 */
const UPDATE_FIELDS = ['name', 'opening_hours', 'website'];
const IMPORT_OPTIONS = { trusted: true, updateFields: UPDATE_FIELDS, matchScope: 'source_id' };

/** Rough bounding boxes so we only ever import places inside the wanted state. */
const STATE_BOXES = {
  VIC: { minLat: -39.2, maxLat: -33.95, minLng: 140.9, maxLng: 150.05 },
};

/** Full ODbL credit line, matching the existing live rows. */
function creditText(date) {
  return `Data \u00A9 OpenStreetMap contributors, ODbL 1.0 - imported ${date}`;
}

function parseArgs(argv) {
  const args = {
    file: process.env.OSM_EXTRACT || null,
    dryRun: false,
    limit: 0,
    state: DEFAULT_STATE,
    date: null,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--dry-run' || arg === '--dryrun') args.dryRun = true;
    else if (arg === '--limit') { args.limit = Number(argv[i + 1]) || 0; i += 1; }
    else if (arg === '--state') { args.state = (argv[i + 1] || DEFAULT_STATE).toUpperCase(); i += 1; }
    else if (arg === '--date') { args.date = argv[i + 1] || null; i += 1; }
    else if (!args.file) args.file = arg;
  }
  return args;
}

/** Is this point inside the state we import (default Victoria)? */
function inState(lat, lng, state) {
  const box = STATE_BOXES[String(state || '').toUpperCase()];
  if (!box) return true;
  return Number.isFinite(lat) && Number.isFinite(lng) &&
    lat >= box.minLat && lat <= box.maxLat && lng >= box.minLng && lng <= box.maxLng;
}

/* ------------------------------------------------------------------ */
/* Which OSM elements are kindness places we want to list              */
/* ------------------------------------------------------------------ */

/** social_facility values that describe a kindness place, mapped to our type. */
const KEEP_SOCIAL_FACILITY = {
  food_bank: 'food_bank',
  community_fridge: 'food_bank',
  community_pantry: 'food_bank',
  soup_kitchen: 'community_meal',
  outreach: 'charity',
  welfare: 'charity',
};

/**
 * Names we must never list, even if the tags look harmless. Shelters and
 * refuges are left off the map deliberately, for the safety of the people who
 * use them, along with all forms of aged care.
 */
const SKIP_NAME_RE =
  /nursing|aged care|retirement|group home|assisted living|shelter|refuge/i;

/** Which of our place types does this OSM element match? Returns null to skip. */
function classify(tags) {
  if (!tags) return null;
  // Anything explicitly private is not a public kindness place.
  if (String(tags.access || '').toLowerCase() === 'private') return null;

  const name = String(tags.name || '');
  const socialFacility = String(tags.social_facility || '').toLowerCase();

  // Safety: never list aged care, shelters or refuges.
  if (SKIP_NAME_RE.test(name)) return null;

  // A known social_facility value always wins; an unknown one falls through and
  // is skipped (only the keep list is allowed).
  if (KEEP_SOCIAL_FACILITY[socialFacility]) return KEEP_SOCIAL_FACILITY[socialFacility];

  if (/neighbourhood house/i.test(name)) return 'neighbourhood_house';
  if (tags.amenity === 'food_bank') return 'food_bank';
  if (tags.amenity === 'community_fridge' || tags.amenity === 'community_pantry') return 'food_bank';
  if (tags.amenity === 'soup_kitchen') return 'community_meal';
  if (tags.amenity === 'community_centre') return 'community_centre';
  if (tags.shop === 'charity') return 'op_shop';
  if (tags.shop === 'second_hand' && /charity|op ?shop/i.test(`${tags.second_hand || ''} ${name}`)) {
    return 'op_shop';
  }
  if (tags.office === 'charity') return 'charity';
  return null;
}

/* ------------------------------------------------------------------ */
/* Reading OSM / GeoJSON files                                          */
/* ------------------------------------------------------------------ */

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

const OSM_TYPE_BY_LETTER = { n: 'node', w: 'way', r: 'relation' };

/**
 * Parse an osmium/OSM id into { osmType, osmId }. Accepts "node/123",
 * "n123", "n/123", and a bare number combined with a declared type.
 */
function parseOsmId(rawId, fallbackType) {
  const id = String(rawId === undefined || rawId === null ? '' : rawId).trim();
  let match = /^(node|way|relation)\/(\d+)$/i.exec(id);
  if (match) return { osmType: match[1].toLowerCase(), osmId: match[2] };
  match = /^([nwr])[\/:_]?(\d+)$/i.exec(id);
  if (match) return { osmType: OSM_TYPE_BY_LETTER[match[1].toLowerCase()], osmId: match[2] };
  match = /^(\d+)$/.exec(id);
  if (match) return { osmType: String(fallbackType || 'node').toLowerCase(), osmId: match[1] };
  return null;
}

function featureToElement(feature) {
  if (!feature || typeof feature !== 'object') return null;
  const props = feature.properties || {};
  const tags = props.tags && typeof props.tags === 'object' ? { ...props.tags } : { ...props };
  delete tags.tags;

  const coordinate = geometryPoint(feature.geometry);
  if (!coordinate || !Number.isFinite(coordinate.lat) || !Number.isFinite(coordinate.lng)) return null;

  const declaredType = String(props['@type'] || '').toLowerCase();
  const rawId = props['@id'] || feature.id || props.id || '';
  const parsed = parseOsmId(rawId, declaredType);
  if (!parsed) return null;

  return { osmType: parsed.osmType, osmId: parsed.osmId, tags, lat: coordinate.lat, lng: coordinate.lng };
}

function loadGeoJson(text) {
  const parsed = JSON.parse(text);
  const features = Array.isArray(parsed) ? parsed
    : parsed.type === 'FeatureCollection' ? parsed.features
      : parsed.type === 'Feature' ? [parsed]
        : (parsed.features || []);
  return features.map(featureToElement).filter(Boolean);
}

/** A GeoJSON Text Sequence has one feature per line, optionally RS-prefixed. */
function parseGeoJsonSeqLine(line) {
  const trimmed = String(line === undefined || line === null ? '' : line).replace(/^\u001e/, '').trim();
  if (!trimmed) return null;
  try {
    return JSON.parse(trimmed);
  } catch (error) {
    return null;
  }
}

function elementsFromGeoJsonSeqText(text) {
  return String(text || '')
    .split(/\r?\n/)
    .map((line) => featureToElement(parseGeoJsonSeqLine(line)))
    .filter(Boolean);
}

async function readGeoJsonSeq(stream) {
  const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });
  const elements = [];
  for await (const line of rl) {
    const element = featureToElement(parseGeoJsonSeqLine(line));
    if (element) elements.push(element);
  }
  return elements;
}

function osmiumHelp(detail) {
  return 'Could not read the .pbf extract. Install osmium-tool so "osmium export" works, ' +
    'or export a .geojsonseq/.geojson extract and point OSM_EXTRACT at it. ' +
    `Underlying error: ${detail}`;
}

/** Convert a .pbf extract to a GeoJSON stream with osmium and read it. */
function loadPbf(file) {
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawn('osmium', ['export', '-f', 'geojsonseq', '--add-unique-id=type_id', file]);
    } catch (error) {
      reject(new Error(osmiumHelp(error.message)));
      return;
    }

    let stderr = '';
    let settled = false;
    const fail = (error) => {
      if (settled) return;
      settled = true;
      reject(error);
    };

    child.on('error', (error) => fail(new Error(osmiumHelp(error.message))));
    child.stderr.on('data', (chunk) => { stderr += chunk.toString(); });
    readGeoJsonSeq(child.stdout).then((elements) => {
      if (settled) return;
      settled = true;
      resolve(elements);
    }).catch((error) => fail(error));
    child.on('close', (code) => {
      if (code !== 0) fail(new Error(`osmium export exited with code ${code}. ${stderr.trim()}`));
    });
  });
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

async function loadElements(file) {
  const extension = path.extname(file).toLowerCase();
  if (extension === '.pbf') return loadPbf(file);

  const text = fs.readFileSync(file, 'utf8');
  if (extension === '.geojsonseq' || extension === '.geojsonl' || extension === '.ndjson') {
    return elementsFromGeoJsonSeqText(text);
  }
  if (extension === '.json' || extension === '.geojson') return loadGeoJson(text);
  if (extension === '.osm' || extension === '.xml') return loadOsmXml(text);

  // Fall back on the content itself.
  const head = text.trimStart();
  if (head.startsWith('{') || head.startsWith('[')) {
    try {
      const elements = loadGeoJson(text);
      if (elements.length) return elements;
    } catch (error) {
      // Not one JSON document - it may be a line-per-feature sequence.
    }
    return elementsFromGeoJsonSeqText(text);
  }
  if (head.startsWith('\u001e')) return elementsFromGeoJsonSeqText(text);
  return loadOsmXml(text);
}

/* ------------------------------------------------------------------ */
/* Building records and running                                         */
/* ------------------------------------------------------------------ */

function buildRecords(elements, args = {}) {
  const state = String(args.state || DEFAULT_STATE).toUpperCase();
  const credit = creditText(args.date || new Date().toISOString().slice(0, 10));
  const records = [];

  for (const element of elements) {
    if (!element) continue;
    const tags = element.tags || {};
    const type = classify(tags);
    if (!type) continue;
    const name = String(tags.name || '').trim();
    if (!name) continue;
    if (!inState(element.lat, element.lng, state)) continue;

    const address = [tags['addr:housenumber'], tags['addr:street']].filter(Boolean).join(' ');
    records.push({
      name,
      type,
      description: String(tags.description || '').trim(),
      address,
      suburb: String(tags['addr:suburb'] || tags['addr:city'] || '').trim(),
      state,
      postcode: String(tags['addr:postcode'] || '').trim(),
      country: 'AU',
      lat: element.lat,
      lng: element.lng,
      opening_hours: String(tags.opening_hours || '').trim(),
      phone: String(tags.phone || tags['contact:phone'] || '').trim(),
      website: String(tags.website || tags['contact:website'] || '').trim(),
      source: SOURCE,
      source_url: `https://www.openstreetmap.org/${element.osmType}/${element.osmId}`,
      source_id: `${element.osmType}/${element.osmId}`,
      licence: LICENCE,
      credit,
    });
  }

  return args.limit > 0 ? records.slice(0, args.limit) : records;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.file || !fs.existsSync(args.file)) {
    console.error('Set OSM_EXTRACT (or pass a path) to a local .pbf, .osm, .geojson or .geojsonseq extract.');
    process.exitCode = 1;
    return;
  }

  const elements = await loadElements(args.file);
  const records = buildRecords(elements, { state: args.state, limit: args.limit, date: args.date });

  const db = openDatabase();
  const report = importRecords(db, records, { ...IMPORT_OPTIONS, dryRun: args.dryRun });
  db.close();

  console.log(`\n${report.dryRun ? 'DRY RUN (nothing saved)' : 'IMPORT'}: ${args.file} (OpenStreetMap, ${args.state})`);
  console.log(`  OSM elements read : ${elements.length}`);
  console.log(`  kept as listings  : ${records.length}`);
  console.log(`  inserted          : ${report.created}`);
  console.log(`  updated           : ${report.updated}`);
  console.log(`  unchanged         : ${report.unchanged}`);
  console.log(`  skipped           : ${report.skipped}`);
  for (const row of report.skippedRows.slice(0, 20)) {
    console.log(`    row ${row.row}${row.name ? ` (${row.name})` : ''}: ${row.reason}`);
  }
  console.log('');
}

module.exports = {
  SOURCE,
  LICENCE,
  DEFAULT_STATE,
  UPDATE_FIELDS,
  IMPORT_OPTIONS,
  STATE_BOXES,
  parseArgs,
  creditText,
  inState,
  classify,
  parseOsmId,
  featureToElement,
  geometryPoint,
  loadGeoJson,
  parseGeoJsonSeqLine,
  elementsFromGeoJsonSeqText,
  loadElements,
  buildRecords,
  main,
};

if (require.main === module) {
  main().catch((error) => {
    console.error(error.message || error);
    process.exitCode = 1;
  });
}

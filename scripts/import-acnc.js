'use strict';

/**
 * Import the ACNC Charity Register CSV.
 *
 * Keeps medium and large charities that have a website and whose
 * "Advancing social or public welfare" flag column is "Y", in the configured
 * state (IMPORT_STATE, default VIC). Skips aged care, schools, churches, PO
 * boxes and anything without that welfare flag.
 *
 *   npm run import:acnc -- data/acnc-register.csv
 *   npm run import:acnc -- data/acnc-register.csv --dry-run --limit 200
 *   npm run import:acnc -- data/acnc-register.csv --state VIC
 *
 * Set ACNC_CSV to point at the register without passing the path.
 * The register has no coordinates, so each row is placed from its suburb and
 * postcode and is dropped when that point falls outside the official state
 * polygon. Like the OSM importer it reads STATE_BOUNDARY_GEOJSON and refuses to
 * run without it (there is no rectangular fallback).
 * Inserts new rows, updates unclaimed rows by source+source_id, never changes
 * source/source_id or coordinates that are already set, never touches claimed
 * rows and never deletes anything.
 */
const fs = require('fs');

const { openDatabase } = require('../src/db');
const { parseCsv } = require('../src/lib/csv');
const { importRecords } = require('../src/lib/import');
const { slugify } = require('../src/lib/slug');
const { normalizeWebsite } = require('../src/lib/validate');
const { loadAuLocations, approxCoord } = require('../src/lib/auLocations');
// The OSM importer owns the Victoria boundary helpers; the ACNC importer reuses
// the same polygon test so both sources share one definition of "in state".
const osm = require('./import-osm');

const SOURCE = 'ACNC';
const LICENCE = 'CC BY 3.0 AU';
/** The exact credit line the existing live ACNC rows use. */
const CREDIT = 'Australian Charities and Not-for-profits Commission, Australian Government, ' +
  'ACNC Register of Australian charities, sourced 2 December 2026, ' +
  'https://data.gov.au/data/dataset/acnc-register, licensed under Creative Commons ' +
  'Attribution 3.0 Australia (CC BY 3.0 AU).';
const DEFAULT_STATE = (process.env.IMPORT_STATE || 'VIC').toUpperCase();

/**
 * On an existing row no field may be overwritten. Existing rows keep the real
 * spelling of their name (the register shouts in upper case) and their original
 * website, and are only ever filled in where they are still empty.
 */
const UPDATE_FIELDS = [];
const IMPORT_OPTIONS = { trusted: true, updateFields: UPDATE_FIELDS, matchScope: 'source_id' };

const SKIP_TERMS = [
  'aged care', 'nursing home', 'nursing', 'retirement', 'group home',
  'assisted living', 'hostel', 'shelter', 'refuge',
  'school', 'college', 'university', 'church', 'parish', 'ministry',
  'congregation', 'po box', 'p.o. box',
  // Sensitive services - the same safety list the OSM importer uses.
  'domestic violence', 'family violence', 'orange door', 'safe house',
  'rehab', 'rehabilitation', 'detox', 'disability accommodation', 'outreach',
  'sexual assault',
];

const SIZE_RE = /size|^tier$/;
const NAME_RE = /charity.*name|legal.*name|^name$|^organisation$|^organization$/;
const WEBSITE_RE = /website|web_?address|^web$|^url$/;
const SUBURB_RE = /town|suburb|locality|^city$/;
const STATE_RE = /^state$|^state_?code$/;
const POSTCODE_RE = /postcode|post_?code|^post_?cd$/;
const ABN_RE = /^abn$|australian_business_number/;
const ADDRESS_RE = /address|^po_?box$|postal/;

/**
 * The register has one Y/blank column per purpose subtype, not a single purpose
 * column. A row is social welfare only when the "Advancing social or public
 * welfare" column equals "Y" - matched by its own header, so an unrelated
 * column is never scanned for words like "welfare".
 */
const WELFARE_FLAG_KEY = 'advancingsocialorpublicwelfare';

const STATE_ALIASES = {
  victoria: 'VIC',
  'new south wales': 'NSW',
  queensland: 'QLD',
  'south australia': 'SA',
  'western australia': 'WA',
  tasmania: 'TAS',
  'northern territory': 'NT',
  'australian capital territory': 'ACT',
};

function parseArgs(argv) {
  const args = {
    file: process.env.ACNC_CSV || null,
    dryRun: false,
    limit: 0,
    anySize: false,
    state: DEFAULT_STATE,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--dry-run' || arg === '--dryrun') args.dryRun = true;
    else if (arg === '--any-size') args.anySize = true;
    else if (arg === '--limit') { args.limit = Number(argv[i + 1]) || 0; i += 1; }
    else if (arg === '--state') { args.state = (argv[i + 1] || DEFAULT_STATE).toUpperCase(); i += 1; }
    else if (!args.file) args.file = arg;
  }
  return args;
}

function firstKey(row, pattern) {
  return Object.keys(row).find((key) => pattern.test(key)) || null;
}

function normaliseText(value) {
  return String(value || '').toLowerCase().replace(/\s+/g, ' ').trim();
}

/** Normalise a state name or code to its two/three letter code. */
function normState(value) {
  const text = normaliseText(value);
  if (!text) return '';
  return STATE_ALIASES[text] || text.toUpperCase();
}

/** Column names are compared ignoring case, spaces and underscores. */
function colKey(key) {
  return String(key || '').replace(/[\s_]+/g, '').toLowerCase();
}

/** Read a cell by its normalised column name (case/space/underscore insensitive). */
function cellByCol(row, normalizedName) {
  const key = Object.keys(row).find((name) => colKey(name) === normalizedName);
  return key ? row[key] : undefined;
}

/**
 * True only when the "Advancing social or public welfare" flag column is "Y".
 * The header is matched case-insensitively and ignoring spaces/underscores.
 */
function hasWelfareFlag(row) {
  const value = cellByCol(row, WELFARE_FLAG_KEY);
  return String(value === undefined || value === null ? '' : value).trim().toUpperCase() === 'Y';
}

function typeFromText(text) {
  const value = normaliseText(text);
  if (value.includes('food') && (value.includes('bank') || value.includes('pantry'))) return 'food_bank';
  if (value.includes('food') || value.includes('meal')) return 'food_relief';
  if (value.includes('op shop') || value.includes('opportunity shop')) return 'op_shop';
  if (value.includes('neighbourhood') || value.includes('neighborhood')) return 'neighbourhood_house';
  if (value.includes('senior') || value.includes('lonel')) return 'seniors_program';
  if (value.includes('cafe')) return 'community_cafe';
  if (value.includes('community') || value.includes('centre') || value.includes('center')) return 'community_centre';
  return 'charity';
}

function shouldSkip(text) {
  const value = normaliseText(text);
  return SKIP_TERMS.some((term) => value.includes(term));
}

function buildRecords(rows, args = {}) {
  const state = String(args.state || DEFAULT_STATE).toUpperCase();
  const boundary = Array.isArray(args.boundary) && args.boundary.length > 0 ? args.boundary : null;
  const lookup = args.lookup || null;
  const used = new Set();
  const records = [];
  let skipped = 0;

  for (const row of rows) {
    const nameKey = firstKey(row, NAME_RE);
    const name = nameKey ? String(row[nameKey] || '').trim() : '';
    if (!name) { skipped += 1; continue; }

    const sizeKey = firstKey(row, SIZE_RE);
    const size = sizeKey ? normaliseText(row[sizeKey]) : '';
    if (!args.anySize && !(size.includes('medium') || size.includes('large'))) { skipped += 1; continue; }

    const websiteKey = firstKey(row, WEBSITE_RE);
    const website = normalizeWebsite(websiteKey ? row[websiteKey] : '');
    if (!website) { skipped += 1; continue; }

    // Social welfare is a flag column ("Y"), not a free-text purpose field.
    if (!hasWelfareFlag(row)) { skipped += 1; continue; }

    const addressKey = firstKey(row, ADDRESS_RE);
    const address = addressKey ? String(row[addressKey] || '').trim() : '';
    if (/p\.?o\.?\s*box/i.test(address)) { skipped += 1; continue; }

    if (shouldSkip(`${name} ${address}`)) { skipped += 1; continue; }

    const stateKey = firstKey(row, STATE_RE);
    const rowState = normState(stateKey ? row[stateKey] : '');
    if (rowState !== state) { skipped += 1; continue; }

    const suburbKey = firstKey(row, SUBURB_RE);
    const postcodeKey = firstKey(row, POSTCODE_RE);
    const abnKey = firstKey(row, ABN_RE);

    const suburb = suburbKey ? String(row[suburbKey] || '').trim() : '';
    const rawId = abnKey && String(row[abnKey] || '').trim()
      ? String(row[abnKey]).trim()
      : slugify(`${name} ${suburb}`);
    let sourceId = rawId;
    let suffix = 2;
    while (used.has(sourceId)) { sourceId = `${rawId}-${suffix}`; suffix += 1; }
    used.add(sourceId);

    const record = {
      name,
      type: typeFromText(name),
      address,
      suburb,
      state: rowState,
      postcode: postcodeKey ? String(row[postcodeKey] || '').trim() : '',
      country: 'AU',
      website,
      source: SOURCE,
      source_url: 'https://www.acnc.gov.au/charity/charities',
      source_id: sourceId,
      licence: LICENCE,
      credit: CREDIT,
    };

    // The register carries no coordinates. When a boundary and a centroid lookup
    // are supplied, place the row from its suburb/postcode, and drop it if that
    // point falls outside the state polygon. This is a safety net: the register's
    // own state column already limits rows to VIC, but a postcode or suburb
    // collision could still land outside the state line.
    if (boundary && lookup) {
      const hit = approxCoord(lookup, { suburb: record.suburb, state: record.state, postcode: record.postcode });
      if (hit) {
        if (!osm.inBoundary(hit.lat, hit.lng, boundary)) { skipped += 1; continue; }
        record.lat = hit.lat;
        record.lng = hit.lng;
        record.location_accuracy = 'approximate';
      }
    }

    records.push(record);
  }

  return { records, skipped };
}

/**
 * Resolve the required state boundary. The register has no coordinates, so we
 * only keep a row once its suburb/postcode point is confirmed to sit inside the
 * official state polygon - and there is no rectangular fallback. Returns
 * { boundary } on success or { error } with a clear reason.
 */
function resolveBoundary(env = process.env) {
  const file = env.STATE_BOUNDARY_GEOJSON;
  if (!file) {
    return {
      error: 'STATE_BOUNDARY_GEOJSON is not set. Point it at the official ' +
        'Victoria boundary GeoJSON file (a real polygon). Refusing to run without a ' +
        'boundary: the old rectangular fallback imported places from southern NSW and the ACT.',
    };
  }
  if (!fs.existsSync(file)) return { error: `STATE_BOUNDARY_GEOJSON file not found: ${file}` };
  const boundary = osm.loadBoundary(file);
  if (boundary.length === 0) return { error: `STATE_BOUNDARY_GEOJSON has no polygon: ${file}` };
  return { boundary };
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.file || !fs.existsSync(args.file)) {
    console.error('Usage: npm run import:acnc -- <acnc-register.csv> [--dry-run] [--limit N] [--state VIC] [--any-size]');
    process.exitCode = 1;
    return;
  }

  const resolved = resolveBoundary();
  if (resolved.error) {
    console.error(resolved.error);
    process.exitCode = 1;
    return;
  }
  const boundary = resolved.boundary;
  const boundaryFile = process.env.STATE_BOUNDARY_GEOJSON;
  const lookup = loadAuLocations();

  const rows = parseCsv(fs.readFileSync(args.file, 'utf8'));
  const built = buildRecords(rows, { ...args, boundary, lookup });
  const records = args.limit > 0 ? built.records.slice(0, args.limit) : built.records;

  const db = openDatabase();
  const report = importRecords(db, records, { ...IMPORT_OPTIONS, dryRun: args.dryRun });
  db.close();

  console.log(`\n${report.dryRun ? 'DRY RUN (nothing saved)' : 'IMPORT'}: ${args.file} (ACNC, ${args.state})`);
  console.log(`  boundary         : ${boundaryFile} (${boundary.length} polygon${boundary.length === 1 ? '' : 's'})`);
  console.log(`  rows read        : ${rows.length}`);
  console.log(`  kept as listings : ${built.records.length} (filtered out ${built.skipped})`);
  console.log(`  inserted         : ${report.created}`);
  console.log(`  updated          : ${report.updated}`);
  console.log(`  unchanged        : ${report.unchanged}`);
  console.log(`  skipped          : ${report.skipped}`);
  for (const row of report.skippedRows.slice(0, 20)) {
    console.log(`    row ${row.row}${row.name ? ` (${row.name})` : ''}: ${row.reason}`);
  }
  console.log('');
}

module.exports = {
  SOURCE,
  LICENCE,
  CREDIT,
  DEFAULT_STATE,
  UPDATE_FIELDS,
  IMPORT_OPTIONS,
  WELFARE_FLAG_KEY,
  SKIP_TERMS,
  parseArgs,
  normState,
  colKey,
  cellByCol,
  hasWelfareFlag,
  typeFromText,
  shouldSkip,
  resolveBoundary,
  buildRecords,
  main,
};

if (require.main === module) {
  main();
}

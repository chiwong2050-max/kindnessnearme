'use strict';

/**
 * Import a council / open-data CSV of places.
 *
 * CSV columns: name,address,suburb,lat,lng,type,url
 *
 *   npm run import:council -- data/casey.csv --source "City of Casey"
 *   npm run import:council -- data/melbourne.csv --source "City of Melbourne" --dry-run
 *
 * Inserts new rows, updates unclaimed rows from the same source+source_id,
 * never touches claimed rows and never deletes anything.
 */
const fs = require('fs');

const { openDatabase } = require('../src/db');
const { parseCsv } = require('../src/lib/csv');
const { importRecords } = require('../src/lib/import');
const { slugify } = require('../src/lib/slug');
const { isKnownType } = require('../src/lib/types');

function parseArgs(argv) {
  const args = {
    file: null, source: 'Council open data', licence: '', credit: '', state: '', dryRun: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--dry-run' || arg === '--dryrun') args.dryRun = true;
    else if (arg === '--source') { args.source = argv[i + 1] || args.source; i += 1; }
    else if (arg === '--licence' || arg === '--license') { args.licence = argv[i + 1] || ''; i += 1; }
    else if (arg === '--credit') { args.credit = argv[i + 1] || ''; i += 1; }
    else if (arg === '--state') { args.state = argv[i + 1] || ''; i += 1; }
    else if (!args.file) args.file = arg;
  }
  return args;
}

/** Map a free-text council category onto one of our known types. */
function normalizeType(value) {
  const text = String(value || '').toLowerCase().trim();
  if (isKnownType(text)) return text;
  if (text.includes('food') && text.includes('bank')) return 'food_bank';
  if (text.includes('food')) return 'food_relief';
  if (text.includes('meal')) return 'community_meal';
  if (text.includes('op shop') || text.includes('opportunity shop') || text.includes('second hand')) return 'op_shop';
  if (text.includes('neighbourhood') || text.includes('neighborhood')) return 'neighbourhood_house';
  if (text.includes('senior') || text.includes('lonel')) return 'seniors_program';
  if (text.includes('volunteer')) return 'volunteer_group';
  if (text.includes('cafe')) return 'community_cafe';
  if (text.includes('charity')) return 'charity';
  if (text.includes('community') || text.includes('centre') || text.includes('center')) return 'community_centre';
  return 'other';
}

/** Build rows for the shared importer, giving each row a stable source_id. */
function buildRecords(rows, args) {
  const licence = args.licence || `${args.source} open data`;
  const credit = args.credit || `Data from ${args.source}`;
  const used = new Set();
  const records = [];

  for (const row of rows) {
    const name = String(row.name || '').trim();
    if (!name) continue;
    const suburb = String(row.suburb || '').trim();

    let sourceId = slugify(`${name} ${suburb}`);
    let suffix = 2;
    while (used.has(sourceId)) {
      sourceId = `${slugify(`${name} ${suburb}`)}-${suffix}`;
      suffix += 1;
    }
    used.add(sourceId);

    const url = String(row.url || row.website || '').trim();
    records.push({
      name,
      type: normalizeType(row.type),
      address: String(row.address || '').trim(),
      suburb,
      state: String(row.state || args.state || '').trim(),
      postcode: String(row.postcode || '').trim(),
      country: 'AU',
      lat: row.lat,
      lng: row.lng,
      website: url,
      source: args.source,
      source_url: url,
      source_id: sourceId,
      licence,
      credit,
    });
  }
  return records;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.file || !fs.existsSync(args.file)) {
    console.error('Usage: npm run import:council -- <file.csv> [--source "..."] [--licence "..."] [--credit "..."] [--state VIC] [--dry-run]');
    process.exitCode = 1;
    return;
  }

  const rows = parseCsv(fs.readFileSync(args.file, 'utf8'));
  const records = buildRecords(rows, args);
  const db = openDatabase();
  const report = importRecords(db, records, { dryRun: args.dryRun, trusted: true });
  db.close();

  console.log(`\n${report.dryRun ? 'DRY RUN (nothing saved)' : 'IMPORT'}: ${args.file} (source: ${args.source})`);
  console.log(`  rows read : ${report.total}`);
  console.log(`  created   : ${report.created}`);
  console.log(`  updated   : ${report.updated}`);
  console.log(`  unchanged : ${report.unchanged}`);
  console.log(`  skipped   : ${report.skipped}`);
  for (const row of report.skippedRows) {
    console.log(`    row ${row.row}${row.name ? ` (${row.name})` : ''}: ${row.reason}`);
  }
  console.log('');
}

if (require.main === module) main();

module.exports = { parseArgs, normalizeType, buildRecords, main };

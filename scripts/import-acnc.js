'use strict';

/**
 * Import the ACNC Charity Register CSV.
 *
 * Keeps medium and large charities that have a website and a social-welfare
 * purpose. Skips aged care, schools, churches and PO boxes.
 *
 *   npm run import:acnc -- data/acnc-register.csv
 *   npm run import:acnc -- data/acnc-register.csv --dry-run --limit 200
 *
 * Set ACNC_CSV to point at the register without passing the path.
 * Inserts new rows, updates unclaimed rows by source+source_id, never touches
 * claimed rows and never deletes anything.
 */
const fs = require('fs');

const { openDatabase } = require('../src/db');
const { parseCsv } = require('../src/lib/csv');
const { importRecords } = require('../src/lib/import');
const { slugify } = require('../src/lib/slug');
const { normalizeWebsite } = require('../src/lib/validate');

const LICENCE = 'ACNC Charity Register - Creative Commons Attribution 3.0 Australia';
const CREDIT = 'Data from the Australian Charities and Not-for-profits Commission (ACNC) Charity Register';

const SOCIAL_WELFARE = [
  'welfare', 'food', 'homeless', 'housing', 'relief', 'community', 'neighbour',
  'neighbor', 'disadvantag', 'vulnerab', 'emergency', 'family', 'youth',
  'senior', 'disabilit', 'refugee', 'migrant', 'mental health', 'crisis',
  'soup', 'poverty', 'volunteer', 'support', 'care',
];

const SKIP_TERMS = [
  'aged care', 'nursing home', 'retirement', 'school', 'college', 'university',
  'church', 'parish', 'ministry', 'congregation', 'po box', 'p.o. box',
];

const SIZE_RE = /size|^tier$/;
const NAME_RE = /charity.*name|legal.*name|^name$|^organisation$|^organization$/;
const WEBSITE_RE = /website|web_?address|^web$|^url$/;
const SUBURB_RE = /town|suburb|locality|^city$/;
const STATE_RE = /^state$|^state_?code$/;
const POSTCODE_RE = /postcode|post_?code|^post_?cd$/;
const ABN_RE = /^abn$|australian_business_number/;
const ADDRESS_RE = /address|^po_?box$|postal/;
const PURPOSE_RE = /purpose|sub_?charity|sub_?type|category|beneficiar|activity|facilit|keyword|pbi|classification|sector|service/;

function parseArgs(argv) {
  const args = { file: process.env.ACNC_CSV || null, dryRun: false, limit: 0, anySize: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--dry-run' || arg === '--dryrun') args.dryRun = true;
    else if (arg === '--any-size') args.anySize = true;
    else if (arg === '--limit') { args.limit = Number(argv[i + 1]) || 0; i += 1; }
    else if (!args.file) args.file = arg;
  }
  return args;
}

function firstKey(row, pattern) {
  return Object.keys(row).find((key) => pattern.test(key)) || null;
}

function typeFromText(text) {
  const value = String(text || '').toLowerCase();
  if (value.includes('food') && (value.includes('bank') || value.includes('pantry'))) return 'food_bank';
  if (value.includes('food') || value.includes('meal')) return 'food_relief';
  if (value.includes('op shop') || value.includes('opportunity shop')) return 'op_shop';
  if (value.includes('neighbourhood') || value.includes('neighborhood')) return 'neighbourhood_house';
  if (value.includes('senior') || value.includes('lonel')) return 'seniors_program';
  if (value.includes('cafe')) return 'community_cafe';
  if (value.includes('community') || value.includes('centre') || value.includes('center')) return 'community_centre';
  return 'charity';
}

function isSocialWelfare(text) {
  const value = String(text || '').toLowerCase();
  return SOCIAL_WELFARE.some((term) => value.includes(term));
}

function shouldSkip(text) {
  const value = String(text || '').toLowerCase();
  return SKIP_TERMS.some((term) => value.includes(term));
}

function buildRecords(rows, args) {
  const used = new Set();
  const records = [];
  let skipped = 0;

  for (const row of rows) {
    const nameKey = firstKey(row, NAME_RE);
    const name = nameKey ? String(row[nameKey] || '').trim() : '';
    if (!name) { skipped += 1; continue; }

    const sizeKey = firstKey(row, SIZE_RE);
    const size = sizeKey ? String(row[sizeKey] || '').toLowerCase() : '';
    if (!args.anySize && !(size.includes('medium') || size.includes('large'))) { skipped += 1; continue; }

    const websiteKey = firstKey(row, WEBSITE_RE);
    const website = normalizeWebsite(websiteKey ? row[websiteKey] : '');
    if (!website) { skipped += 1; continue; }

    const purposeText = Object.keys(row)
      .filter((key) => PURPOSE_RE.test(key))
      .map((key) => row[key])
      .join(' ');
    const allText = `${name} ${purposeText} ${website}`;
    if (shouldSkip(allText)) { skipped += 1; continue; }
    if (!isSocialWelfare(`${name} ${purposeText}`)) { skipped += 1; continue; }

    const addressKey = firstKey(row, ADDRESS_RE);
    const address = addressKey ? String(row[addressKey] || '').trim() : '';
    if (/p\.?o\.?\s*box/i.test(address)) { skipped += 1; continue; }

    const suburbKey = firstKey(row, SUBURB_RE);
    const stateKey = firstKey(row, STATE_RE);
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

    records.push({
      name,
      type: typeFromText(`${name} ${purposeText}`),
      address,
      suburb,
      state: stateKey ? String(row[stateKey] || '').trim() : '',
      postcode: postcodeKey ? String(row[postcodeKey] || '').trim() : '',
      country: 'AU',
      website,
      source: 'ACNC',
      source_url: 'https://www.acnc.gov.au/charity/charities',
      source_id: sourceId,
      licence: LICENCE,
      credit: CREDIT,
    });
  }

  return { records, skipped };
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.file || !fs.existsSync(args.file)) {
    console.error('Usage: npm run import:acnc -- <acnc-register.csv> [--dry-run] [--limit N] [--any-size]');
    process.exitCode = 1;
    return;
  }

  const rows = parseCsv(fs.readFileSync(args.file, 'utf8'));
  const built = buildRecords(rows, args);
  const records = args.limit > 0 ? built.records.slice(0, args.limit) : built.records;

  const db = openDatabase();
  const report = importRecords(db, records, { dryRun: args.dryRun, trusted: true });
  db.close();

  console.log(`\n${report.dryRun ? 'DRY RUN (nothing saved)' : 'IMPORT'}: ${args.file} (ACNC)`);
  console.log(`  rows read        : ${rows.length}`);
  console.log(`  kept as listings : ${built.records.length} (filtered out ${built.skipped})`);
  console.log(`  created          : ${report.created}`);
  console.log(`  updated          : ${report.updated}`);
  console.log(`  unchanged        : ${report.unchanged}`);
  console.log(`  skipped          : ${report.skipped}`);
  for (const row of report.skippedRows.slice(0, 20)) {
    console.log(`    row ${row.row}${row.name ? ` (${row.name})` : ''}: ${row.reason}`);
  }
  console.log('');
}

main();

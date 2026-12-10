'use strict';

/**
 * Command line importer.
 *
 *   npm run import -- samples/sample-listings.csv
 *   npm run import -- data/export.json --dry-run
 *   npm run import -- data/export.csv --trusted
 *
 * Imports never delete rows and never change a row that is already claimed.
 */

const fs = require('fs');
const path = require('path');

const { openDatabase } = require('../src/db');
const { parseCsv } = require('../src/lib/csv');
const { importRecords } = require('../src/lib/import');

function parseArgs(argv) {
  const args = { file: null, dryRun: false, trusted: undefined };
  for (const arg of argv) {
    if (arg === '--dry-run' || arg === '--dryrun') args.dryRun = true;
    else if (arg === '--trusted') args.trusted = true;
    else if (arg === '--untrusted') args.trusted = false;
    else if (!args.file) args.file = arg;
  }
  return args;
}

function loadRecords(file) {
  const text = fs.readFileSync(file, 'utf8');
  const extension = path.extname(file).toLowerCase();
  if (extension === '.json') {
    const parsed = JSON.parse(text);
    return Array.isArray(parsed) ? parsed : (Array.isArray(parsed.listings) ? parsed.listings : []);
  }
  return parseCsv(text);
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.file) {
    console.error('Usage: npm run import -- <file.csv|file.json> [--dry-run] [--trusted|--untrusted]');
    process.exitCode = 1;
    return;
  }
  if (!fs.existsSync(args.file)) {
    console.error(`File not found: ${args.file}`);
    process.exitCode = 1;
    return;
  }

  const records = loadRecords(args.file);
  const db = openDatabase();
  const report = importRecords(db, records, { dryRun: args.dryRun, trusted: args.trusted });
  db.close();

  const mode = report.dryRun ? 'DRY RUN (nothing saved)' : 'IMPORT';
  console.log(`\n${mode}: ${args.file}`);
  console.log(`  rows read : ${report.total}`);
  console.log(`  created   : ${report.created}`);
  console.log(`  updated   : ${report.updated}`);
  console.log(`  unchanged : ${report.unchanged}`);
  console.log(`  skipped   : ${report.skipped}`);
  if (report.skippedRows.length) {
    console.log('  skipped rows:');
    for (const row of report.skippedRows) {
      console.log(`    row ${row.row}${row.name ? ` (${row.name})` : ''}: ${row.reason}`);
    }
  }
  if (report.errors.length) {
    console.log('  errors:');
    for (const error of report.errors) console.log(`    row ${error.row}: ${error.message}`);
    process.exitCode = 1;
  }
  console.log('');
}

main();

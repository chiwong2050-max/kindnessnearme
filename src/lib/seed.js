'use strict';

const { insertListing, normalizeRow } = require('../db');
const { SAMPLE_LISTINGS } = require('../data/sampleListings');

/**
 * Seed the clearly marked [SAMPLE] development rows.
 * Safe to run repeatedly: rows are matched on source+source_id.
 */
function seedSamples(db) {
  const exists = db.prepare('SELECT 1 FROM listings WHERE source = ? AND source_id = ?');
  let created = 0;
  for (const sample of SAMPLE_LISTINGS) {
    if (exists.get(sample.source, sample.source_id)) continue;
    const row = normalizeRow(sample);
    if (!row.slug) {
      row.slug = `${row.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')}`;
    }
    insertListing(db, row);
    created += 1;
  }
  return created;
}

module.exports = { seedSamples };

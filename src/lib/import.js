'use strict';

const { normalizeRow, insertListing, updateListing, isKnownTypeValue } = require('./recordUtils');
const { uniqueSlug } = require('./slug');

/**
 * Trusted official sources may be imported straight to "published" when the
 * required fields are present. Anything else stays "pending" for moderation.
 */
const DEFAULT_TRUSTED_SOURCES = ['openstreetmap', 'acnc', 'city of melbourne', 'wikidata'];

/** A row has the minimum fields we need to publish it safely. */
function hasRequiredFields(row) {
  const hasName = Boolean((row.name || '').trim());
  const hasType = isKnownTypeValue(row.type);
  const hasLocation = Boolean((row.address || '').trim()) ||
    (Number.isFinite(row.lat) && Number.isFinite(row.lng));
  return hasName && hasType && hasLocation;
}

function isTrustedSource(source, trustedSources) {
  const list = trustedSources || DEFAULT_TRUSTED_SOURCES;
  const value = String(source || '').toLowerCase();
  return value !== '' && list.some((entry) => value.includes(String(entry).toLowerCase()));
}

function makeSlugFactory(db) {
  const exists = db.prepare('SELECT 1 FROM listings WHERE slug = ?');
  return (name) => uniqueSlug(name, (candidate) => Boolean(exists.get(candidate)));
}

/** Find an existing row for a record, by source+source_id first, then a close match. */
function findExisting(db, row) {
  if (row.source && row.source_id) {
    const bySourceId = db.prepare(
      'SELECT * FROM listings WHERE source = ? AND source_id = ?'
    ).get(row.source, row.source_id);
    if (bySourceId) return { listing: bySourceId, reason: 'source+source_id' };
  }

  if (row.name) {
    const nameMatches = db.prepare(
      'SELECT * FROM listings WHERE name = ? AND country = ?'
    ).all(row.name, row.country || 'AU');
    if (nameMatches.length === 1) {
      const only = nameMatches[0];
      const bothHaveCoords = Number.isFinite(row.lat) && Number.isFinite(row.lng) &&
        Number.isFinite(only.lat) && Number.isFinite(only.lng);
      if (!bothHaveCoords) return { listing: only, reason: 'name+country' };
      const close = Math.abs(row.lat - only.lat) < 0.005 && Math.abs(row.lng - only.lng) < 0.005;
      if (close) return { listing: only, reason: 'name+country+coords' };
      return null;
    }
    if (nameMatches.length > 1 && Number.isFinite(row.lat) && Number.isFinite(row.lng)) {
      const close = nameMatches.find((entry) =>
        Number.isFinite(entry.lat) && Number.isFinite(entry.lng) &&
        Math.abs(row.lat - entry.lat) < 0.005 && Math.abs(row.lng - entry.lng) < 0.005);
      if (close) return { listing: close, reason: 'name+country+coords' };
    }
  }
  return null;
}

/**
 * Import records without ever deleting a row and without touching claimed rows.
 *
 * @param {object} db
 * @param {Array<object>} records
 * @param {{dryRun?: boolean, trusted?: boolean, trustedSources?: string[], defaultStatus?: string}} options
 */
function importRecords(db, records, options = {}) {
  const dryRun = Boolean(options.dryRun);
  const makeSlug = makeSlugFactory(db);
  const report = {
    dryRun,
    total: records.length,
    created: 0,
    updated: 0,
    unchanged: 0,
    skipped: 0,
    skippedRows: [],
    errors: [],
    createdPreview: [],
    updatedPreview: [],
  };

  const run = db.transaction(() => {
    records.forEach((raw, index) => {
      const rowNumber = index + 1;
      try {
        const row = normalizeRow(raw);
        if (!row.name) {
          report.skipped += 1;
          report.skippedRows.push({ row: rowNumber, reason: 'missing name' });
          return;
        }

        const statusProvided =
          raw.status !== undefined && raw.status !== null && String(raw.status).trim() !== '';

        const trusted = options.trusted !== undefined
          ? Boolean(options.trusted)
          : isTrustedSource(row.source, options.trustedSources);

        if (!statusProvided) {
          row.status = trusted && hasRequiredFields(row) ? 'published' : 'pending';
        }
        if (!row.last_updated) row.last_updated = new Date().toISOString().slice(0, 10);

        const existing = findExisting(db, row);

        if (existing && existing.listing.claimed) {
          report.skipped += 1;
          report.skippedRows.push({
            row: rowNumber,
            name: row.name,
            reason: 'claimed listing is never overwritten',
          });
          return;
        }

        if (existing) {
          const changes = {};
          for (const [key, value] of Object.entries(row)) {
            if (['slug', 'claimed', 'created_at'].includes(key)) continue;
            if (value === null || value === undefined) continue;
            // An import only changes a status when the record states one.
            if (key === 'status' && !statusProvided) continue;
            if (existing.listing[key] !== value) changes[key] = value;
          }
          if (Object.keys(changes).length === 0) {
            report.unchanged += 1;
            return;
          }
          report.updated += 1;
          report.updatedPreview.push({ id: existing.listing.id, name: row.name, matched: existing.reason });
          if (!dryRun) updateListing(db, existing.listing.id, changes);
          return;
        }

        const newRow = { ...row };
        if (!newRow.slug) newRow.slug = makeSlug(newRow.name);
        report.created += 1;
        report.createdPreview.push({
          name: newRow.name,
          status: newRow.status,
          slug: newRow.slug,
        });
        if (!dryRun) insertListing(db, newRow);
      } catch (error) {
        report.errors.push({ row: rowNumber, message: error.message });
        report.skipped += 1;
      }
    });
  });

  run();
  return report;
}

module.exports = { importRecords, isTrustedSource, hasRequiredFields, DEFAULT_TRUSTED_SOURCES };

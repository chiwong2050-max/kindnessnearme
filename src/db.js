'use strict';

const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');

const DEFAULT_DB_PATH = path.join(__dirname, '..', 'data', 'kindnessnearme.sqlite');

/**
 * Open (and if needed create) the SQLite database in WAL mode.
 * Nothing here ever deletes rows.
 */
function openDatabase(dbPath) {
  const file = dbPath || process.env.DB_PATH || DEFAULT_DB_PATH;
  if (file !== ':memory:') {
    fs.mkdirSync(path.dirname(file), { recursive: true });
  }
  const db = new Database(file);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  migrate(db);
  return db;
}

function migrate(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS listings (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      slug          TEXT UNIQUE,
      name          TEXT NOT NULL,
      type          TEXT NOT NULL DEFAULT 'other',
      description   TEXT,
      address       TEXT,
      suburb        TEXT,
      state         TEXT,
      postcode      TEXT,
      country       TEXT NOT NULL DEFAULT 'AU',
      lat           REAL,
      lng           REAL,
      location_accuracy TEXT,
      opening_hours TEXT,
      phone         TEXT,
      website       TEXT,
      source        TEXT,
      source_url    TEXT,
      source_id     TEXT,
      licence       TEXT,
      credit        TEXT,
      status        TEXT NOT NULL DEFAULT 'pending',
      claimed       INTEGER NOT NULL DEFAULT 0,
      last_updated  TEXT,
      created_at    TEXT,
      photo_url     TEXT,
      photo_credit  TEXT,
      indexable     INTEGER NOT NULL DEFAULT 0
    );

    CREATE UNIQUE INDEX IF NOT EXISTS idx_listings_source_id
      ON listings (source, source_id)
      WHERE source_id IS NOT NULL AND source_id <> '';

    CREATE INDEX IF NOT EXISTS idx_listings_status ON listings (status);
    CREATE INDEX IF NOT EXISTS idx_listings_type ON listings (type);
    CREATE INDEX IF NOT EXISTS idx_listings_country ON listings (country);
    CREATE INDEX IF NOT EXISTS idx_listings_suburb ON listings (country, suburb);

    CREATE TABLE IF NOT EXISTS kindness_counter (
      id         INTEGER PRIMARY KEY CHECK (id = 1),
      total      INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT
    );

    INSERT OR IGNORE INTO kindness_counter (id, total, updated_at)
      VALUES (1, 0, NULL);

    CREATE TABLE IF NOT EXISTS kindness_rate (
      ip_hash TEXT NOT NULL,
      day     TEXT NOT NULL,
      count   INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (ip_hash, day)
    );

    CREATE TABLE IF NOT EXISTS reports (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      listing_id INTEGER,
      slug       TEXT,
      reason     TEXT NOT NULL,
      note       TEXT,
      created_at TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_reports_created ON reports (created_at);
  `);

  // Additive migration for databases created before location_accuracy existed.
  const columns = db.prepare('PRAGMA table_info(listings)').all().map((c) => c.name);
  if (!columns.includes('location_accuracy')) {
    db.exec('ALTER TABLE listings ADD COLUMN location_accuracy TEXT');
  }
}

/* ------------------------------------------------------------------ */
/* Listing helpers                                                     */
/* ------------------------------------------------------------------ */

const LISTING_FIELDS = [
  'slug', 'name', 'type', 'description', 'address', 'suburb', 'state',
  'postcode', 'country', 'lat', 'lng', 'location_accuracy', 'opening_hours',
  'phone', 'website',
  'source', 'source_url', 'source_id', 'licence', 'credit', 'status',
  'claimed', 'last_updated', 'created_at', 'photo_url', 'photo_credit',
  'indexable',
];

/**
 * A place page is "enriched" when it has a name and (an address or a map
 * point), plus at least one of: opening hours, phone, website, or a real
 * short description. It also must not be a [SAMPLE] development row.
 */
function isEnriched(listing) {
  if (!listing) return false;
  const name = (listing.name || '').trim();
  if (!name || name.startsWith('[SAMPLE]')) return false;
  const hasLocation = Boolean((listing.address || '').trim()) ||
    (typeof listing.lat === 'number' && typeof listing.lng === 'number' &&
      !Number.isNaN(listing.lat) && !Number.isNaN(listing.lng));
  if (!hasLocation) return false;
  const hasDetail = Boolean((listing.opening_hours || '').trim()) ||
    Boolean((listing.phone || '').trim()) ||
    Boolean((listing.website || '').trim()) ||
    (listing.description || '').trim().length >= 20;
  return hasDetail;
}

function isSample(listing) {
  return Boolean(listing && typeof listing.name === 'string' &&
    listing.name.startsWith('[SAMPLE]'));
}

/** Public (published) rows only. Sample rows never reach the public site. */
function listPublished(db, { type, country, limit } = {}) {
  const where = ["status = 'published'", "name NOT LIKE '[SAMPLE]%'"];
  const params = {};
  if (type) {
    where.push('type = @type');
    params.type = type;
  }
  if (country) {
    where.push('country = @country');
    params.country = country;
  }
  let sql = `SELECT * FROM listings WHERE ${where.join(' AND ')} ORDER BY name COLLATE NOCASE ASC`;
  if (limit) {
    sql += ' LIMIT @limit';
    params.limit = limit;
  }
  return db.prepare(sql).all(params);
}

function getPublishedBySlug(db, slug) {
  return db.prepare(
    "SELECT * FROM listings WHERE slug = ? AND status = 'published' AND name NOT LIKE '[SAMPLE]%'"
  ).get(slug) || null;
}

/**
 * Other published places to link from a place page: the same type first, then
 * the closest ones, staying in the same country. Pending, rejected and sample
 * rows are never returned, and a place never links to itself.
 */
function listNearby(db, listing, limit = 6) {
  if (!listing || listing.id === undefined || listing.id === null) return [];
  const hasCoords = Number.isFinite(listing.lat) && Number.isFinite(listing.lng);
  const order = ['CASE WHEN type = @type THEN 0 ELSE 1 END'];
  if (hasCoords) {
    order.push('CASE WHEN lat IS NULL OR lng IS NULL THEN 1 ELSE 0 END');
    order.push('((lat - @lat) * (lat - @lat) + (lng - @lng) * (lng - @lng))');
  }
  order.push("CASE WHEN suburb IS NOT NULL AND suburb <> '' AND suburb = @suburb THEN 0 ELSE 1 END");
  order.push("CASE WHEN state IS NOT NULL AND state <> '' AND state = @state THEN 0 ELSE 1 END");
  order.push('name COLLATE NOCASE ASC');

  return db.prepare(`
    SELECT * FROM listings
    WHERE status = 'published'
      AND name NOT LIKE '[SAMPLE]%'
      AND id <> @id
      AND country = @country
    ORDER BY ${order.join(', ')}
    LIMIT @limit
  `).all({
    id: listing.id,
    type: listing.type,
    country: listing.country || 'AU',
    suburb: listing.suburb || '',
    state: listing.state || '',
    lat: hasCoords ? listing.lat : null,
    lng: hasCoords ? listing.lng : null,
    limit,
  });
}

function getById(db, id) {
  return db.prepare('SELECT * FROM listings WHERE id = ?').get(id) || null;
}

function listPending(db) {
  return db.prepare(
    "SELECT * FROM listings WHERE status = 'pending' ORDER BY created_at ASC, id ASC"
  ).all();
}

function distinctTypes(db) {
  return db.prepare(
    "SELECT DISTINCT type FROM listings WHERE status = 'published' AND name NOT LIKE '[SAMPLE]%' ORDER BY type"
  ).all().map((r) => r.type);
}

function distinctCountries(db) {
  return db.prepare(
    "SELECT DISTINCT country FROM listings WHERE status = 'published' AND name NOT LIKE '[SAMPLE]%' ORDER BY country"
  ).all().map((r) => (r.country || 'AU').toLowerCase());
}

function insertListing(db, data) {
  const row = normalizeRow(data);
  row.created_at = row.created_at || new Date().toISOString();
  // Defaults apply only when inserting a brand new row. A partial update must
  // never reset an existing row back to type "other" or status "pending".
  if (row.country === null || row.country === undefined) row.country = 'AU';
  if (row.status === null || row.status === undefined) row.status = 'pending';
  if (row.type === null || row.type === undefined) row.type = 'other';
  const fields = LISTING_FIELDS.filter((f) => row[f] !== undefined);
  const sql = `INSERT INTO listings (${fields.join(', ')}) VALUES (${fields.map((f) => '@' + f).join(', ')})`;
  const info = db.prepare(sql).run(pick(row, fields));
  return info.lastInsertRowid;
}

function updateListing(db, id, data) {
  const row = normalizeRow(data);
  const fields = LISTING_FIELDS.filter((f) => {
    if (row[f] === undefined) return false;
    // These columns are NOT NULL; an update must never blank them.
    if ((f === 'type' || f === 'status') && row[f] === null) return false;
    return true;
  });
  if (fields.length === 0) return;
  const sql = `UPDATE listings SET ${fields.map((f) => `${f} = @${f}`).join(', ')} WHERE id = @id`;
  db.prepare(sql).run({ ...pick(row, fields), id });
}

function setStatus(db, id, status) {
  db.prepare('UPDATE listings SET status = ? WHERE id = ?').run(status, id);
}

function normalizeRow(data) {
  const row = {};
  for (const field of LISTING_FIELDS) {
    if (data[field] === undefined) continue;
    let value = data[field];
    if (typeof value === 'string') value = value.trim();
    if (value === '') value = null;
    if (field === 'lat' || field === 'lng') {
      value = value === null || value === undefined ? null : Number(value);
      if (value !== null && Number.isNaN(value)) value = null;
    }
    if (field === 'claimed' || field === 'indexable') {
      value = value === true || value === 1 || value === '1' || value === 'true' ? 1 : 0;
    }
    if (field === 'country' && value) value = String(value).toUpperCase();
    row[field] = value;
  }
  return row;
}

function pick(obj, keys) {
  const out = {};
  for (const key of keys) out[key] = obj[key];
  return out;
}

/* ------------------------------------------------------------------ */
/* Kindness counter                                                    */
/* ------------------------------------------------------------------ */

function getKindnessTotal(db) {
  const row = db.prepare('SELECT total FROM kindness_counter WHERE id = 1').get();
  return row ? row.total : 0;
}

function incrementKindnessTotal(db, amount = 1) {
  db.prepare(
    'UPDATE kindness_counter SET total = total + ?, updated_at = ? WHERE id = 1'
  ).run(amount, new Date().toISOString());
  return getKindnessTotal(db);
}

/** Simple per-day, per-IP allowance. Returns the count used today. */
function recordKindnessTap(db, ipHash, day, limit) {
  const row = db.prepare(
    'SELECT count FROM kindness_rate WHERE ip_hash = ? AND day = ?'
  ).get(ipHash, day);
  if (row && row.count >= limit) {
    return { allowed: false, count: row.count };
  }
  if (row) {
    db.prepare('UPDATE kindness_rate SET count = count + 1 WHERE ip_hash = ? AND day = ?')
      .run(ipHash, day);
    return { allowed: true, count: row.count + 1 };
  }
  db.prepare('INSERT INTO kindness_rate (ip_hash, day, count) VALUES (?, ?, 1)')
    .run(ipHash, day);
  return { allowed: true, count: 1 };
}

/* ------------------------------------------------------------------ */
/* Listing reports                                                     */
/* ------------------------------------------------------------------ */

/** Save a one-tap report about a listing. Reports are never deleted here. */
function insertReport(db, { listing_id, slug, reason, note, created_at } = {}) {
  const info = db.prepare(
    'INSERT INTO reports (listing_id, slug, reason, note, created_at) ' +
    'VALUES (@listing_id, @slug, @reason, @note, @created_at)'
  ).run({
    listing_id: listing_id === undefined ? null : listing_id,
    slug: slug || null,
    reason,
    note: note || null,
    created_at: created_at || new Date().toISOString(),
  });
  return info.lastInsertRowid;
}

function countReports(db) {
  return db.prepare('SELECT COUNT(*) AS total FROM reports').get().total;
}

module.exports = {
  DEFAULT_DB_PATH,
  openDatabase,
  LISTING_FIELDS,
  isEnriched,
  isSample,
  listPublished,
  getPublishedBySlug,
  listNearby,
  getById,
  listPending,
  distinctTypes,
  distinctCountries,
  insertListing,
  updateListing,
  setStatus,
  normalizeRow,
  getKindnessTotal,
  incrementKindnessTotal,
  recordKindnessTap,
  insertReport,
  countReports,
};

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');

const { makeApp, insertListing } = require('./helpers');
const { importRecords } = require('../src/lib/import');

function countRows(db) {
  return db.prepare('SELECT COUNT(*) AS total FROM listings').get().total;
}

test('import creates a new row', async (t) => {
  const { db, close } = makeApp();
  t.after(close);

  const report = importRecords(db, [{
    name: 'Imported Food Relief',
    type: 'food_relief',
    address: '1 Import Road',
    suburb: 'Melbourne',
    country: 'AU',
    source: 'OpenStreetMap',
    source_id: 'osm-node-1',
    licence: 'ODbL 1.0',
    credit: 'Imported from OpenStreetMap',
  }]);

  assert.equal(report.created, 1);
  assert.equal(report.updated, 0);
  const row = db.prepare('SELECT * FROM listings WHERE source_id = ?').get('osm-node-1');
  assert.ok(row);
  assert.ok(row.slug);
  // A trusted official source with the required fields may publish directly.
  assert.equal(row.status, 'published');
});

test('import defaults untrusted sources to pending', async (t) => {
  const { db, close } = makeApp();
  t.after(close);

  importRecords(db, [{ name: 'Sketchy Source Place', type: 'other', address: '9 Unknown Way', source: 'some blog', source_id: 'blog-1' }]);
  const row = db.prepare('SELECT * FROM listings WHERE source_id = ?').get('blog-1');
  assert.equal(row.status, 'pending');
});

test('import updates an unclaimed row matched on source and source_id', async (t) => {
  const { db, close } = makeApp();
  t.after(close);

  importRecords(db, [{ name: 'Original Name', type: 'op_shop', address: '2 Update Street', source: 'OpenStreetMap', source_id: 'osm-node-2' }]);
  const before = db.prepare('SELECT * FROM listings WHERE source_id = ?').get('osm-node-2');

  const report = importRecords(db, [{ name: 'Original Name', type: 'op_shop', address: '2 Update Street', opening_hours: 'Mon-Fri 9-5', source: 'OpenStreetMap', source_id: 'osm-node-2' }]);

  assert.equal(report.updated, 1);
  assert.equal(report.created, 0);
  const after = db.prepare('SELECT * FROM listings WHERE source_id = ?').get('osm-node-2');
  assert.equal(after.id, before.id);
  assert.equal(after.opening_hours, 'Mon-Fri 9-5');
  assert.equal(countRows(db), 1);
});

test('import never changes a claimed row and never deletes rows', async (t) => {
  const { db, close } = makeApp();
  t.after(close);

  importRecords(db, [{ name: 'Claimed Place', type: 'charity', address: '3 Claimed Court', source: 'OpenStreetMap', source_id: 'osm-node-3' }]);
  db.prepare("UPDATE listings SET claimed = 1, address = '3 Claimed Court (verified by owner)' WHERE source_id = ?").run('osm-node-3');
  const before = db.prepare('SELECT * FROM listings WHERE source_id = ?').get('osm-node-3');
  const totalBefore = countRows(db);

  const report = importRecords(db, [{ name: 'Claimed Place', type: 'charity', address: 'CHANGED BY IMPORT', source: 'OpenStreetMap', source_id: 'osm-node-3' }]);

  assert.equal(report.updated, 0);
  assert.equal(report.skipped, 1);
  assert.equal(report.skippedRows[0].reason, 'claimed listing is never overwritten');

  const after = db.prepare('SELECT * FROM listings WHERE source_id = ?').get('osm-node-3');
  assert.equal(after.address, before.address);
  assert.equal(countRows(db), totalBefore, 'imports must never delete rows');
});

test('a dry run changes nothing', async (t) => {
  const { db, close } = makeApp();
  t.after(close);

  const before = countRows(db);
  const report = importRecords(db, [
    { name: 'Dry Run Place', type: 'other', address: '4 Dry Run Drive', source: 'OpenStreetMap', source_id: 'osm-node-4' },
  ], { dryRun: true });

  assert.equal(report.dryRun, true);
  assert.equal(report.created, 1, 'the preview should still report what would happen');
  assert.equal(countRows(db), before, 'a dry run must not write anything');
});

test('rows without a name are skipped and reported', async (t) => {
  const { db, close } = makeApp();
  t.after(close);

  const report = importRecords(db, [
    { name: '', type: 'other', source: 'OpenStreetMap', source_id: 'bad-1' },
    { name: 'Good Row', type: 'other', address: '5 Good Grove', source: 'OpenStreetMap', source_id: 'good-1' },
  ]);

  assert.equal(report.created, 1);
  assert.equal(report.skipped, 1);
  assert.equal(report.skippedRows[0].reason, 'missing name');
});

test('the admin import page requires a sign in', async (t) => {
  const { app, close } = makeApp();
  t.after(close);

  const res = await request(app).get('/admin/import');
  assert.equal(res.status, 302);
  assert.equal(res.headers.location, '/admin/login');
});

/* ------------------------------------------------------------------ */
/* Partial updates must not reset an existing row                      */
/* ------------------------------------------------------------------ */

test('a partial import update does not reset type or status', async (t) => {
  const { db, close } = makeApp();
  t.after(close);

  importRecords(db, [{
    name: 'Partial Update Place',
    type: 'charity',
    address: '7 Partial Place',
    source: 'OpenStreetMap',
    source_id: 'osm-node-7',
  }]);
  const before = db.prepare('SELECT * FROM listings WHERE source_id = ?').get('osm-node-7');
  assert.equal(before.type, 'charity');
  assert.equal(before.status, 'published');

  const report = importRecords(db, [{
    name: 'Partial Update Place',
    address: '7 Partial Place',
    opening_hours: 'Daily 8am-8pm',
    source: 'OpenStreetMap',
    source_id: 'osm-node-7',
  }]);

  assert.equal(report.updated, 1);
  const after = db.prepare('SELECT * FROM listings WHERE source_id = ?').get('osm-node-7');
  assert.equal(after.type, 'charity', 'a partial update must not reset type to "other"');
  assert.equal(after.status, 'published', 'a partial update must not reset status to "pending"');
  assert.equal(after.opening_hours, 'Daily 8am-8pm');
});

test('an admin-style partial update does not reset type or status', async (t) => {
  const { db, close } = makeApp();
  t.after(close);

  const listing = insertListing(db, { type: 'community_centre', status: 'published' });
  const api = require('../src/db');
  api.updateListing(db, listing.id, { description: 'A new description only, nothing else changed here.' });

  const after = api.getById(db, listing.id);
  assert.equal(after.type, 'community_centre', 'type must be kept when it is not part of the update');
  assert.equal(after.status, 'published', 'status must be kept when it is not part of the update');
});

/* ------------------------------------------------------------------ */
/* Matching rules: (source+source_id) OR (normalised name within 150m) */
/* ------------------------------------------------------------------ */

test('import matches an existing place by normalised name within 150 m', async (t) => {
  const { db, close } = makeApp();
  t.after(close);

  insertListing(db, {
    name: 'Eastside Food Bank',
    type: 'food_bank',
    lat: -37.8136,
    lng: 144.9631,
  });

  const report = importRecords(db, [{
    name: '  EASTSIDE   food bank ',
    type: 'food_bank',
    address: '1 East Street',
    lat: -37.8140,
    lng: 144.9635,
    source: 'Some Council',
    source_id: 'council-east-1',
  }]);

  assert.equal(report.created, 0, 'a close name match must not create a duplicate');
  assert.equal(report.updated, 1);
  assert.equal(countRows(db), 1);
});

test('import never matches on a name alone when there are no coordinates', async (t) => {
  const { db, close } = makeApp();
  t.after(close);

  insertListing(db, { name: 'Solo Name Place', type: 'charity' });

  const report = importRecords(db, [{
    name: 'Solo Name Place',
    type: 'charity',
    address: '9 Nowhere Road',
    source: 'Another Source',
    source_id: 'other-1',
  }]);

  assert.equal(report.created, 1, 'a row without coordinates must never match by name');
  assert.equal(report.updated, 0);
  assert.equal(countRows(db), 2);
});

test('import does not match the same name when it is far away', async (t) => {
  const { db, close } = makeApp();
  t.after(close);

  insertListing(db, { name: 'Far Apart Place', type: 'op_shop', lat: -37.8136, lng: 144.9631 });

  const report = importRecords(db, [{
    name: 'Far Apart Place',
    type: 'op_shop',
    address: '2 Far Road',
    lat: -37.95,
    lng: 144.9631,
    source: 'Another Source',
    source_id: 'other-2',
  }]);

  assert.equal(report.created, 1, 'the same name more than 150 m away is a different place');
  assert.equal(report.updated, 0);
  assert.equal(countRows(db), 2);
});

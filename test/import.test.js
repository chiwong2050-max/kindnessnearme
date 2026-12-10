'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');

const { makeApp } = require('./helpers');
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

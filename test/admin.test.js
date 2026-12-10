'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');

const { makeApp, insertListing } = require('./helpers');

async function signIn(app) {
  const res = await request(app).post('/admin/login').type('form').send({ password: 'test-admin-password' });
  assert.equal(res.status, 302);
  assert.equal(res.headers.location, '/admin');
  return res.headers['set-cookie'];
}

test('the admin area is behind a password', async (t) => {
  const { app, close } = makeApp();
  t.after(close);

  const blocked = await request(app).get('/admin');
  assert.equal(blocked.status, 302);
  assert.equal(blocked.headers.location, '/admin/login');

  const wrong = await request(app).post('/admin/login').type('form').send({ password: 'nope' });
  assert.equal(wrong.status, 401);
});

test('a moderator can sign in and approve a pending place', async (t) => {
  const { app, db, close } = makeApp();
  t.after(close);

  const pending = insertListing(db, { slug: 'awaiting-place', name: 'Awaiting Place', status: 'pending' });
  const cookie = await signIn(app);

  const dashboard = await request(app).get('/admin').set('Cookie', cookie);
  assert.equal(dashboard.status, 200);
  assert.match(dashboard.text, /Awaiting Place/);

  const before = await request(app).get('/help');
  assert.doesNotMatch(before.text, /Awaiting Place/);

  const approved = await request(app).post(`/admin/listings/${pending.id}/approve`).set('Cookie', cookie).type('form').send({});
  assert.equal(approved.status, 302);

  const after = await request(app).get('/help');
  assert.match(after.text, /Awaiting Place/);
});

test('a moderator can reject a pending place', async (t) => {
  const { app, db, close } = makeApp();
  t.after(close);

  const pending = insertListing(db, { slug: 'reject-me', name: 'Reject Me Place', status: 'pending' });
  const cookie = await signIn(app);

  await request(app).post(`/admin/listings/${pending.id}/reject`).set('Cookie', cookie).type('form').send({});

  const row = db.prepare('SELECT status FROM listings WHERE id = ?').get(pending.id);
  assert.equal(row.status, 'rejected');

  const help = await request(app).get('/help');
  assert.doesNotMatch(help.text, /Reject Me Place/);
});

test('the import preview runs from the admin area', async (t) => {
  const { app, db, close } = makeApp();
  t.after(close);

  const cookie = await signIn(app);
  const csv = [
    'name,type,address,suburb,country,source,source_id,licence,credit',
    'Preview Place,food_bank,7 Preview Parade,Melbourne,AU,OpenStreetMap,osm-preview-1,ODbL 1.0,From OpenStreetMap',
  ].join('\n');

  const res = await request(app)
    .post('/admin/import')
    .set('Cookie', cookie)
    .field('format', 'csv')
    .field('dry_run', '1')
    .field('text', csv);

  assert.equal(res.status, 200);
  assert.match(res.text, /Dry run result/);
  // A dry run must not have written the row.
  assert.equal(db.prepare('SELECT COUNT(*) AS total FROM listings').get().total, 0);

  const saved = await request(app)
    .post('/admin/import')
    .set('Cookie', cookie)
    .field('format', 'csv')
    .field('text', csv);

  assert.equal(saved.status, 200);
  assert.match(saved.text, /Import result/);
  assert.equal(db.prepare('SELECT COUNT(*) AS total FROM listings').get().total, 1);
});

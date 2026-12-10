'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');

const { makeApp } = require('./helpers');
const { setStatus } = require('../src/db');

const VALID_FORM = {
  name: 'Example Community Kitchen',
  type: 'community_meal',
  address: '12 Example Street',
  suburb: 'Melbourne',
  state: 'VIC',
  postcode: '3000',
  country: 'AU',
  opening_hours: 'Sundays 12pm-2pm',
  phone: '03 1234 5678',
  website: 'example.org',
  description: 'A weekly community meal run by local volunteers in a hall.',
  contact_email: 'organiser@example.org',
  website_confirm: '',
};

test('a new submission is saved as pending and is not public yet', async (t) => {
  const { app, db, close } = makeApp();
  t.after(close);

  const res = await request(app).post('/add').type('form').send(VALID_FORM);
  assert.equal(res.status, 201);
  assert.match(res.text, /Thank you/);
  assert.match(res.text, /after a moderator/);

  const row = db.prepare('SELECT * FROM listings WHERE name = ?').get(VALID_FORM.name);
  assert.ok(row, 'the submission should be stored');
  assert.equal(row.status, 'pending');

  // Not visible on the public list pages.
  const help = await request(app).get('/help');
  assert.doesNotMatch(help.text, /Example Community Kitchen/);
  const near = await request(app).get('/near');
  assert.doesNotMatch(near.text, /Example Community Kitchen/);
  // And not reachable as a place page.
  const place = await request(app).get(`/place/${row.slug}`);
  assert.equal(place.status, 404);
});

test('an approved submission appears on the public list', async (t) => {
  const { app, db, close } = makeApp();
  t.after(close);

  await request(app).post('/add').type('form').send(VALID_FORM);
  const row = db.prepare('SELECT * FROM listings WHERE name = ?').get(VALID_FORM.name);

  setStatus(db, row.id, 'published');

  const help = await request(app).get('/help');
  assert.match(help.text, /Example Community Kitchen/);

  const place = await request(app).get(`/place/${row.slug}`);
  assert.equal(place.status, 200);
});

test('the form rejects unsafe content and missing required fields', async (t) => {
  const { app, db, close } = makeApp();
  t.after(close);

  const missing = await request(app).post('/add').type('form').send({ name: 'x', type: '', address: '', suburb: '' });
  assert.equal(missing.status, 400);
  assert.match(missing.text, /Please add the name/);
  assert.equal(db.prepare('SELECT COUNT(*) AS total FROM listings').get().total, 0);

  const unsafe = await request(app).post('/add').type('form').send({
    ...VALID_FORM,
    name: 'Cheap casino betting tips',
  });
  assert.equal(unsafe.status, 400);
  assert.match(unsafe.text, /not allowed/);
  assert.equal(db.prepare('SELECT COUNT(*) AS total FROM listings').get().total, 0);
});

test('the honeypot field blocks bots', async (t) => {
  const { app, db, close } = makeApp();
  t.after(close);

  const res = await request(app).post('/add').type('form').send({ ...VALID_FORM, website_confirm: 'spam' });
  assert.equal(res.status, 400);
  assert.equal(db.prepare('SELECT COUNT(*) AS total FROM listings').get().total, 0);
});

test('submissions are rate limited per IP', async (t) => {
  const { app, db, close } = makeApp();
  t.after(close);

  for (let i = 0; i < 5; i += 1) {
    const res = await request(app).post('/add').type('form').send({ ...VALID_FORM, name: `Rate Limit Place ${i}` });
    assert.equal(res.status, 201, `submission ${i} should be accepted`);
  }

  const blocked = await request(app).post('/add').type('form').send({ ...VALID_FORM, name: 'Rate Limit Place 6' });
  assert.equal(blocked.status, 429);
  assert.equal(db.prepare('SELECT COUNT(*) AS total FROM listings').get().total, 5);
});

test('input is escaped, so tags cannot be injected into the page', async (t) => {
  const { app, db, close } = makeApp();
  t.after(close);

  const res = await request(app).post('/add').type('form').send({
    ...VALID_FORM,
    name: 'Nice <script>alert(1)</script> Place',
  });
  assert.equal(res.status, 201);

  const row = db.prepare('SELECT * FROM listings WHERE name LIKE ?').get('%Nice%Place%');
  assert.ok(row);
  assert.doesNotMatch(row.name, /<script>/);

  setStatus(db, row.id, 'published');
  const help = await request(app).get('/help');
  assert.doesNotMatch(help.text, /<script>alert\(1\)<\/script>/);
});

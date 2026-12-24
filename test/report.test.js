'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');

const { makeApp, insertListing } = require('./helpers');

test('a listing page offers a one-tap report form that needs no login', async (t) => {
  const { app, db, close } = makeApp();
  t.after(close);

  insertListing(db, { slug: 'reportable-place', name: 'Reportable Place' });
  const res = await request(app).get('/place/reportable-place');

  assert.equal(res.status, 200);
  assert.match(res.text, /Report an issue or suggest an update/);
  assert.match(res.text, /action="\/api\/report"/);
  assert.match(res.text, /name="reason"/);
  assert.match(res.text, /Link broken/);
  assert.match(res.text, /Organization closed \/ moved/);
  assert.match(res.text, /Wrong details/);
  assert.match(res.text, /Inappropriate content/);
  assert.match(res.text, /name="note"/);
});

test('a report is saved to the database and confirmed instantly', async (t) => {
  const { app, db, close } = makeApp();
  t.after(close);

  insertListing(db, { slug: 'saved-place', name: 'Saved Place' });
  const res = await request(app)
    .post('/api/report')
    .set('Accept', 'application/json')
    .send({ slug: 'saved-place', reason: 'wrong_details', note: 'The phone number changed.' });

  assert.equal(res.status, 200);
  assert.equal(res.body.ok, true);
  assert.match(res.body.message, /Thank you/);

  const saved = db.prepare('SELECT * FROM reports ORDER BY id DESC').get();
  assert.ok(saved, 'the report should be saved');
  assert.equal(saved.slug, 'saved-place');
  assert.equal(saved.reason, 'wrong_details');
  assert.match(saved.note, /phone number/);
});

test('a report with no reason or an unknown place is rejected and nothing is saved', async (t) => {
  const { app, db, close } = makeApp();
  t.after(close);

  insertListing(db, { slug: 'known-place', name: 'Known Place' });

  const noReason = await request(app)
    .post('/api/report')
    .set('Accept', 'application/json')
    .send({ slug: 'known-place', reason: '' });
  assert.equal(noReason.status, 400);
  assert.equal(noReason.body.ok, false);

  const unknown = await request(app)
    .post('/api/report')
    .set('Accept', 'application/json')
    .send({ slug: 'ghost-place', reason: 'link_broken' });
  assert.equal(unknown.status, 404);

  assert.equal(db.prepare('SELECT COUNT(*) AS total FROM reports').get().total, 0);
});

test('a filled honeypot is treated as spam and nothing is saved', async (t) => {
  const { app, db, close } = makeApp();
  t.after(close);

  insertListing(db, { slug: 'spam-place', name: 'Spam Place' });
  const res = await request(app)
    .post('/api/report')
    .set('Accept', 'application/json')
    .send({ slug: 'spam-place', reason: 'link_broken', website_confirm: 'buy now' });

  assert.equal(res.status, 400);
  assert.equal(db.prepare('SELECT COUNT(*) AS total FROM reports').get().total, 0);
});

test('the report form still works without JavaScript as a plain form post', async (t) => {
  const { app, db, close } = makeApp();
  t.after(close);

  insertListing(db, { slug: 'nojs-place', name: 'No JS Place' });
  const res = await request(app)
    .post('/api/report')
    .set('Accept', 'text/html')
    .type('form')
    .send({ slug: 'nojs-place', reason: 'closed_moved' });

  assert.equal(res.status, 303);
  assert.equal(res.headers.location, '/place/nojs-place?report=ok');
  assert.equal(db.prepare('SELECT COUNT(*) AS total FROM reports').get().total, 1);
});

test('reports are rate limited per address', async (t) => {
  const { app, db, close } = makeApp();
  t.after(close);

  insertListing(db, { slug: 'busy-place', name: 'Busy Place' });

  let sawLimit = false;
  for (let i = 0; i < 25; i += 1) {
    const res = await request(app)
      .post('/api/report')
      .set('Accept', 'application/json')
      .send({ slug: 'busy-place', reason: 'wrong_details' });
    if (res.status === 429) {
      sawLimit = true;
      break;
    }
  }
  assert.ok(sawLimit, 'expected the report endpoint to rate limit after a burst');
});

test('the footer links to the more helpful apps and the cards gallery', async (t) => {
  const { app, close } = makeApp();
  t.after(close);

  const res = await request(app).get('/');
  assert.equal(res.status, 200);
  assert.match(res.text, /More helpful apps from us/);
  assert.match(res.text, /href="https:\/\/localeventfinder\.community\/\?utm_source=kindnessnearme\.org"/);
  assert.match(res.text, /href="https:\/\/neighborlocal\.community\/\?utm_source=kindnessnearme\.org"/);
  assert.match(res.text, /href="https:\/\/listnear\.app\/\?utm_source=kindnessnearme\.org"/);
  assert.match(res.text, /href="https:\/\/dealpass\.app\/\?utm_source=kindnessnearme\.org"/);
  assert.match(res.text, /href="\/cards\/"/);
});

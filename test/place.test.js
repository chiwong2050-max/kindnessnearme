'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');

const { makeApp, insertListing } = require('./helpers');

test('an enriched published place page is indexable and shows its credit line', async (t) => {
  const { app, db, close } = makeApp();
  t.after(close);

  const listing = insertListing(db, { slug: 'enriched-place', name: 'Enriched Place' });
  const res = await request(app).get('/place/enriched-place');

  assert.equal(res.status, 200);
  assert.match(res.text, /Enriched Place/);
  assert.match(res.text, /Test credit line for a test listing/);
  assert.match(res.text, /CC BY 4\.0/);
  assert.match(res.text, /<meta name="robots" content="index,follow">/);
  assert.match(res.text, new RegExp(`/place/${listing.slug}`));
});

test('a thin place page is noindex,follow', async (t) => {
  const { app, db, close } = makeApp();
  t.after(close);

  insertListing(db, {
    slug: 'thin-place',
    name: 'Thin Place',
    description: '',
    opening_hours: '',
    phone: '',
    website: '',
  });

  const res = await request(app).get('/place/thin-place');
  assert.equal(res.status, 200);
  assert.match(res.text, /<meta name="robots" content="noindex,follow">/);
});

test('pending and unknown places are not on the public site', async (t) => {
  const { app, db, close } = makeApp();
  t.after(close);

  insertListing(db, { slug: 'pending-place', name: 'Pending Place', status: 'pending' });

  const pending = await request(app).get('/place/pending-place');
  assert.equal(pending.status, 404);

  const missing = await request(app).get('/place/never-existed');
  assert.equal(missing.status, 404);
});

test('place pages advertise their own link and title for sharing', async (t) => {
  const { app, db, close } = makeApp();
  t.after(close);

  insertListing(db, { slug: 'shareable-place', name: 'Shareable Place' });
  const res = await request(app).get('/place/shareable-place');

  assert.match(res.text, /data-share-url="https:\/\/kindnessnearme\.org\/place\/shareable-place"/);
  assert.match(res.text, /data-share-title="Shareable Place - KindnessNearMe"/);
  assert.match(res.text, /property="og:title" content="Shareable Place"/);
});

test('we never invent fields we do not have', async (t) => {
  const { app, db, close } = makeApp();
  t.after(close);

  insertListing(db, {
    slug: 'no-contact-place',
    name: 'No Contact Place',
    phone: '',
    website: '',
    opening_hours: '',
  });

  const res = await request(app).get('/place/no-contact-place');
  assert.equal(res.status, 200);
  assert.doesNotMatch(res.text, /<dt>Phone<\/dt>/);
  assert.doesNotMatch(res.text, /<dt>Website<\/dt>/);
  assert.doesNotMatch(res.text, /<dt>Opening hours<\/dt>/);
});

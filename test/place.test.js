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

test('a thin place gets a fuller meta description that matches og:description', async (t) => {
  const { app, db, close } = makeApp();
  t.after(close);

  insertListing(db, {
    slug: 'thin-meta-place',
    name: 'Thin Meta Place',
    type: 'op_shop',
    description: 'Op shop.',
    address: '57 Main Street',
    suburb: 'Garfield',
    state: 'VIC',
    country: 'AU',
  });

  const res = await request(app).get('/place/thin-meta-place');
  const match = res.text.match(/<meta name="description" content="([^"]*)">/);
  assert.ok(match, 'the page has a meta description');
  const description = match[1];
  assert.ok(description.length >= 120 && description.length <= 160, `length was ${description.length}`);
  assert.match(description, /Thin Meta Place/);
  assert.match(description, /op shop in Garfield, VIC/);
  assert.match(description, /: address 57 Main Street/);
  assert.match(description, /phone 03 0000 0000/);
  assert.match(description, /opening hours/);
  assert.match(description, /\. Map and nearby places\.$/);
  assert.doesNotMatch(description, /\u2026/);
  assert.ok(
    res.text.includes(`<meta property="og:description" content="${description}">`),
    'og:description uses the same text'
  );
});

test('a long address is shortened before the suburb, and the description ends cleanly', async (t) => {
  const { app, db, close } = makeApp();
  t.after(close);

  insertListing(db, {
    slug: 'long-meta-place',
    name: 'St Vincent de Paul food van - Narre Warren',
    type: 'community_meal',
    description: 'A community meal van.',
    address: 'Narre Warren IGA (near bus stop) Webb Street',
    suburb: 'Narre Warren',
    state: 'VIC',
    country: 'AU',
    phone: '1800 305 330',
    opening_hours: 'Mon-Fri 9am-5pm',
  });

  const res = await request(app).get('/place/long-meta-place');
  const match = res.text.match(/<meta name="description" content="([^"]*)">/);
  assert.ok(match, 'the page has a meta description');
  const description = match[1];
  assert.ok(description.length <= 160, `length was ${description.length}`);
  assert.match(description, /in Narre Warren, VIC/);
  assert.match(description, /phone 1800 305 330/);
  assert.match(description, /opening hours/);
  assert.match(description, /\. Map and nearby places\.$/);
  assert.doesNotMatch(description, /\u2026/);
});

test('place pages link to nearby published places, never pending ones', async (t) => {
  const { app, db, close } = makeApp();
  t.after(close);

  insertListing(db, { slug: 'nearby-centre', name: 'Nearby Centre', type: 'op_shop' });
  insertListing(db, { slug: 'nearby-shop', name: 'Nearby Shop', type: 'op_shop' });
  insertListing(db, { slug: 'nearby-pending', name: 'Pending Nearby', status: 'pending' });

  const res = await request(app).get('/place/nearby-centre');
  assert.equal(res.status, 200);
  assert.match(res.text, /id="nearby-heading"/);
  assert.match(res.text, /href="\/place\/nearby-shop"/);
  assert.doesNotMatch(res.text, /href="\/place\/nearby-pending"/);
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

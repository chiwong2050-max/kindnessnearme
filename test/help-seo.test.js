'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');

const { makeApp, insertListing } = require('./helpers');

test('a type filter page canonicalises to itself, not to /help', async (t) => {
  const { app, db, close } = makeApp();
  t.after(close);

  insertListing(db, { slug: 'typed-op-shop', name: 'Typed Op Shop', type: 'op_shop' });

  const res = await request(app).get('/help?type=op_shop');
  assert.equal(res.status, 200);
  assert.match(res.text, /<link rel="canonical" href="https:\/\/kindnessnearme\.org\/help\?type=op_shop">/);
  assert.match(res.text, /<meta property="og:url" content="https:\/\/kindnessnearme\.org\/help\?type=op_shop">/);
  assert.match(res.text, /<meta name="description" content="[^"]*op shop[^"]*">/i);
});

test('/help itself keeps the plain canonical and gets a search-friendly title', async (t) => {
  const { app, close } = makeApp();
  t.after(close);

  const res = await request(app).get('/help');
  assert.equal(res.status, 200);
  assert.match(res.text, /<link rel="canonical" href="https:\/\/kindnessnearme\.org\/help">/);
  assert.match(res.text, /<title>Food banks, soup vans &amp; community help near you - KindnessNearMe<\/title>/);
  assert.match(
    res.text,
    /<meta name="description" content="Find food banks, community meals, soup vans, op shops and community centres near you\./
  );
});

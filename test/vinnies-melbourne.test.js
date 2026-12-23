'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');

const { makeApp, insertListing } = require('./helpers');

test('the Vinnies near me page lists Vinnies op shops near Melbourne and Geelong', async (t) => {
  const { app, db, close } = makeApp();
  t.after(close);

  insertListing(db, {
    slug: 'vinnies-cbd', name: 'Vinnies', type: 'op_shop',
    address: '1 Test Street', suburb: 'Melbourne', lat: -37.8136, lng: 144.9631,
  });
  insertListing(db, {
    slug: 'vinnies-brunswick', name: 'Vinnies Brunswick', type: 'op_shop',
    address: '2 Test Road', suburb: 'Brunswick', lat: -37.767, lng: 144.96,
  });
  // Same name and type, about 65 km away: in the Geelong group, not Melbourne.
  insertListing(db, {
    slug: 'vinnies-geelong', name: 'Vinnies Geelong', type: 'op_shop',
    address: '3 Far Road', suburb: 'Geelong', lat: -38.1499, lng: 144.3617,
  });
  // A Vinnies op shop listed under its full society name is included too.
  insertListing(db, {
    slug: 'vinnies-full-name', name: 'St Vincent de Paul Society Op Shop', type: 'op_shop',
    address: '6 Long Road', suburb: 'Carlton', lat: -37.8, lng: 144.97,
  });
  // A real Vinnies service, but not an op shop.
  insertListing(db, {
    slug: 'vinnies-doveton', name: 'St Vinnies - Doveton Conference', type: 'food_relief',
    address: '4 Food Road', suburb: 'Doveton', lat: -37.990345, lng: 145.23866,
  });
  // An op shop near Melbourne, but not a Vinnies one.
  insertListing(db, {
    slug: 'other-op-shop', name: 'Other Op Shop', type: 'op_shop',
    address: '5 Other Road', suburb: 'Melbourne', lat: -37.81, lng: 144.96,
  });

  const res = await request(app).get('/vinnies-melbourne');
  assert.equal(res.status, 200);
  assert.match(res.text, /<title>St Vinnies Near Me: Melbourne &amp; Geelong Op Shops - KindnessNearMe<\/title>/);
  assert.match(res.text, /<meta name="robots" content="index,follow">/);
  assert.match(res.text, /<link rel="canonical" href="https:\/\/kindnessnearme\.org\/vinnies-melbourne">/);
  assert.match(res.text, /<h1>St Vinnies near me: op shops in Melbourne and Geelong<\/h1>/);

  // The nearest shop in each area is answered at the top of the page, with links.
  assert.match(res.text, /Nearest to Melbourne CBD:/);
  assert.match(res.text, /Nearest to Geelong:/);
  assert.match(res.text, /href="\/place\/vinnies-cbd/);
  assert.match(res.text, /href="\/place\/vinnies-geelong/);
  assert.match(res.text, /Which Vinnies is nearest to me\?/);
  assert.match(res.text, /Is Vinnies open now\?/);

  assert.match(res.text, /id="melbourne-heading"/);
  assert.match(res.text, /id="geelong-heading"/);
  assert.match(res.text, /href="\/place\/vinnies-cbd/);
  assert.match(res.text, /href="\/place\/vinnies-brunswick/);
  assert.match(res.text, /href="\/place\/vinnies-full-name/);
  assert.match(res.text, /href="\/place\/vinnies-geelong/);
  assert.doesNotMatch(res.text, /vinnies-doveton/);
  assert.doesNotMatch(res.text, /other-op-shop/);

  // One H1, and the FAQ + store list both have matching structured data.
  assert.equal((res.text.match(/<h1>/g) || []).length, 1);
  assert.match(res.text, /"@type":"ItemList"/);
  assert.match(res.text, /"@type":"FAQPage"/);
  assert.match(res.text, /"@type":"BreadcrumbList"/);
});

test('the op shop hub and the page sitemap link to the Vinnies Melbourne page', async (t) => {
  const { app, close } = makeApp();
  t.after(close);

  const help = await request(app).get('/help?type=op_shop');
  assert.match(help.text, /href="\/vinnies-melbourne"/);

  const sitemap = await request(app).get('/sitemap-pages.xml');
  assert.match(sitemap.text, /<loc>https:\/\/kindnessnearme\.org\/vinnies-melbourne<\/loc>/);
});

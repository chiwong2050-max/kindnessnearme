'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');

const { makeApp, insertListing } = require('./helpers');
const { loadAuLocations, approxCoord } = require('../src/lib/auLocations');

const lookup = loadAuLocations();

test('the bundled AU list resolves a postcode and suburb', () => {
  const hit = approxCoord(lookup, { suburb: 'Melbourne', state: 'VIC', postcode: '3000' });
  assert.ok(hit, 'Melbourne 3000 should be in the bundled list');
  assert.ok(hit.lat < -37 && hit.lat > -39, 'latitude should be in Victoria');
  assert.ok(hit.lng > 144 && hit.lng < 146, 'longitude should be in Victoria');
});

test('a suburban postcode and state resolve even without a known suburb', () => {
  const hit = approxCoord(lookup, { state: 'VIC', postcode: '3065' });
  assert.ok(hit, 'Fitzroy 3065 should resolve from the postcode alone');
});

test('an unknown place returns nothing instead of a guess', () => {
  assert.equal(approxCoord(lookup, { suburb: 'Zzz Nowhere', state: 'VIC' }), null);
});

test('a place with an approximate location shows the Approximate area note', async (t) => {
  const { app, db, close } = makeApp();
  t.after(close);

  const listing = insertListing(db, { location_accuracy: 'approximate' });
  const res = await request(app).get(`/place/${listing.slug}`);

  assert.equal(res.status, 200);
  assert.match(res.text, /Approximate area/);
});

test('a place with exact coordinates does not show the approximate note', async (t) => {
  const { app, db, close } = makeApp();
  t.after(close);

  const listing = insertListing(db, {});
  const res = await request(app).get(`/place/${listing.slug}`);

  assert.equal(res.status, 200);
  assert.doesNotMatch(res.text, /Approximate area/);
});

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');

const { makeApp, insertListing } = require('./helpers');
const { formatDistance, distanceKm } = require('../src/lib/geo');

test('distances are formatted in metric units only', () => {
  assert.equal(formatDistance(0.42), '420 m');
  assert.equal(formatDistance(0.001), '10 m');
  assert.equal(formatDistance(2.5), '2.5 km');
  assert.equal(formatDistance(9.94), '9.9 km');
  assert.equal(formatDistance(15.4), '15 km');
  assert.equal(formatDistance(null), null);
});

test('haversine distance is roughly right for a known pair', () => {
  // Melbourne CBD to St Kilda is about 6 km.
  const km = distanceKm(-37.8136, 144.9631, -37.8677, 144.9811);
  assert.ok(km > 5.5 && km < 6.5, `expected about 6 km, got ${km}`);
});

test('near-me results are sorted by distance and carry km or m units', async (t) => {
  const { app, db, close } = makeApp();
  t.after(close);

  insertListing(db, { slug: 'far-place', name: 'Far Place', lat: -38.0, lng: 145.2 });
  insertListing(db, { slug: 'close-place', name: 'Close Place', lat: -37.8140, lng: 144.9635 });
  insertListing(db, { slug: 'middle-place', name: 'Middle Place', lat: -37.83, lng: 144.98 });

  const res = await request(app).get('/api/places?lat=-37.8136&lng=144.9631');
  assert.equal(res.status, 200);
  assert.equal(res.body.places.length, 3);

  const names = res.body.places.map((place) => place.name);
  assert.deepEqual(names, ['Close Place', 'Middle Place', 'Far Place']);

  const distances = res.body.places.map((place) => place.distance_text);
  distances.forEach((text) => assert.match(text, /^\d+(\.\d)? (m|km)$/));

  // Distance in metres should be nearest and labelled with metres.
  assert.match(distances[0], /^\d+ m$/);
  // Never feet or miles.
  assert.doesNotMatch(res.text, /miles|feet/i);
});

test('the near page includes a map, a location button, and metric distances', async (t) => {
  const { app, db, close } = makeApp();
  t.after(close);

  insertListing(db, { slug: 'near-me-place', name: 'Near Me Place', lat: -37.8140, lng: 144.9635 });

  const res = await request(app).get('/near?lat=-37.8136&lng=144.9631');
  assert.equal(res.status, 200);
  assert.match(res.text, /id="near-geolocate"/);
  assert.match(res.text, /id="map"/);
  assert.match(res.text, /OpenStreetMap/);
  assert.match(res.text, /away/);
  assert.match(res.text, /Near Me Place/);
  // Distances shown on the page are metric.
  assert.match(res.text, /\d+(\.\d)? (m|km) away/);
});

test('a suburb search works without sharing a location', async (t) => {
  const { app, db, close } = makeApp();
  t.after(close);

  insertListing(db, { slug: 'brunswick-place', name: 'Brunswick Place', suburb: 'Brunswick', lat: -37.7668, lng: 144.9601 });
  insertListing(db, { slug: 'bendigo-place', name: 'Bendigo Place', suburb: 'Bendigo', lat: -36.757, lng: 144.279 });

  const res = await request(app).get('/near?q=Brunswick');
  assert.equal(res.status, 200);
  assert.match(res.text, /Brunswick Place/);
  assert.doesNotMatch(res.text, /Bendigo Place/);
});

test('a listing with no coordinates is still listed, just without a distance', async (t) => {
  const { app, db, close } = makeApp();
  t.after(close);

  insertListing(db, { slug: 'no-coords', name: 'No Coords Place', lat: null, lng: null });

  const res = await request(app).get('/api/places?lat=-37.8136&lng=144.9631');
  assert.equal(res.status, 200);
  const place = res.body.places.find((item) => item.slug === 'no-coords');
  assert.ok(place);
  assert.equal(place.distance_text, null);
});

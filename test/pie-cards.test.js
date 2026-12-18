'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const request = require('supertest');

// Point the card lookup at a local manifest before the app loads, so these
// tests never depend on the network.
const manifestPath = path.join(os.tmpdir(), `pie-manifest-${process.pid}.json`);
fs.writeFileSync(manifestPath, JSON.stringify({
  'place-card-place': {
    url: 'https://kindnessnearme.org/place/card-place',
    side: '/_pie/place-card-place-side.webp',
    og: '/_pie/place-card-place-og.jpg',
    alt: 'Card Place - illustrated header image',
  },
}));
process.env.PIE_MANIFEST_PATH = manifestPath;

const { makeApp, insertListing } = require('./helpers');
const { pieSlug } = require('../src/lib/pieCards');

test('the pie slug matches the server generator rule', () => {
  assert.equal(pieSlug('/place/anglicare-victoria-mission-house'), 'place-anglicare-victoria-mission-house');
  assert.equal(pieSlug('/place/morwell-neighbourhood-house-inc-3256'), 'place-morwell-neighbourhood-house-inc-3256');
  assert.equal(pieSlug('/'), 'home');
  // Query strings are part of the path here; only the characters matter.
  assert.equal(pieSlug('/help?type=food_bank'), 'help-type-food-bank');
  // Percent-encoding is kept as it appears and never decoded.
  assert.equal(pieSlug('/place/caf%C3%A9'), 'place-caf-c3-a9');
  // Longer than 80 characters gets a sha1 suffix: first 70 + "-" + 8 hex.
  const long = pieSlug(`/place/${'a'.repeat(90)}`);
  assert.match(long, /^place-a{64}-[0-9a-f]{8}$/);
  assert.equal(long.length, 79);
});

test('a place with a rendered card shows the side image and the card link preview', async (t) => {
  const { app, db, close } = makeApp();
  t.after(close);

  insertListing(db, { slug: 'card-place', name: 'Card Place' });
  const res = await request(app).get('/place/card-place');

  assert.equal(res.status, 200);
  assert.match(res.text, /class="pie-side"/);
  assert.match(res.text, /src="\/_pie\/place-card-place-side\.webp"/);
  assert.match(res.text, /width="800" height="500"/);
  assert.match(res.text, /alt="Card Place - illustrated header image"/);
  assert.match(res.text, /onerror="this\.closest\('figure'\)\.style\.display='none'"/);
  assert.match(res.text, /property="og:image" content="https:\/\/kindnessnearme\.org\/_pie\/place-card-place-og\.jpg"/);
  assert.match(res.text, /property="og:image:width" content="1200"/);
  assert.match(res.text, /property="og:image:height" content="630"/);
  assert.match(res.text, /name="twitter:image" content="https:\/\/kindnessnearme\.org\/_pie\/place-card-place-og\.jpg"/);
});

test('a place with no rendered card hides the image and keeps the default preview', async (t) => {
  const { app, db, close } = makeApp();
  t.after(close);

  insertListing(db, { slug: 'no-card-place', name: 'No Card Place' });
  const res = await request(app).get('/place/no-card-place');

  assert.equal(res.status, 200);
  assert.doesNotMatch(res.text, /pie-side/);
  assert.doesNotMatch(res.text, /_pie\//);
  assert.match(
    res.text,
    /property="og:image" content="https:\/\/kindnessnearme\.org\/cards\/view\/20261218_kindness-0107_band\.webp"/
  );
  assert.match(res.text, /name="twitter:image" content="https:\/\/kindnessnearme\.org\/cards\/view\//);
});

test('a place with its own real photo keeps the photo and shows no generated card', async (t) => {
  const { app, db, close } = makeApp();
  t.after(close);

  insertListing(db, {
    slug: 'card-place',
    name: 'Card Place',
    photo_url: 'https://media.example.org/photo.jpg',
  });
  const res = await request(app).get('/place/card-place');

  assert.equal(res.status, 200);
  assert.doesNotMatch(res.text, /pie-side/);
  assert.match(res.text, /property="og:image" content="https:\/\/media\.example\.org\/photo\.jpg"/);
  assert.doesNotMatch(res.text, /_pie\/place-card-place-og\.jpg/);
});

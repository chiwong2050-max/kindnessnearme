'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');

const { makeApp, insertListing } = require('./helpers');

test('sample rows are not seeded unless they are explicitly asked for', async (t) => {
  const { app, db, close } = makeApp();
  t.after(close);

  const samples = db.prepare("SELECT COUNT(*) AS total FROM listings WHERE name LIKE '[SAMPLE]%'").get().total;
  assert.equal(samples, 0, 'a production-shaped database must not require sample data');

  const home = await request(app).get('/');
  assert.equal(home.status, 200);
  assert.doesNotMatch(home.text, /\[SAMPLE\]/);
});

test('sample rows never appear on the public site, even when seeded', async (t) => {
  const { app, db, close } = makeApp({ seedSamples: true });
  t.after(close);

  const samples = db.prepare("SELECT COUNT(*) AS total FROM listings WHERE name LIKE '[SAMPLE]%'").get().total;
  assert.equal(samples, 5);

  for (const path of ['/', '/help', '/near', '/sitemap-au.xml']) {
    const res = await request(app).get(path);
    assert.doesNotMatch(res.text, /\[SAMPLE\]/, `${path} should not expose sample rows`);
  }

  const seeded = db.prepare("SELECT slug FROM listings WHERE name LIKE '[SAMPLE]%' LIMIT 1").get();
  const place = await request(app).get(`/place/${seeded.slug}`);
  assert.equal(place.status, 404);
});

test('robots.txt welcomes search and AI answer bots but hides admin and writes', async (t) => {
  const { app, close } = makeApp();
  t.after(close);

  const res = await request(app).get('/robots.txt');
  assert.equal(res.status, 200);
  assert.match(res.text, /User-agent: Googlebot/);
  assert.match(res.text, /User-agent: Bingbot/);
  assert.match(res.text, /User-agent: GPTBot/);
  assert.match(res.text, /User-agent: ClaudeBot/);
  assert.match(res.text, /Disallow: \/admin/);
  assert.match(res.text, /Disallow: \/api\//);
  assert.match(res.text, /Sitemap: https:\/\/kindnessnearme\.org\/sitemap\.xml/);
});

test('sitemaps contain only enriched, published pages', async (t) => {
  const { app, db, close } = makeApp();
  t.after(close);

  insertListing(db, { slug: 'rich-page', name: 'Rich Page', country: 'AU' });
  insertListing(db, {
    slug: 'thin-page',
    name: 'Thin Page',
    country: 'AU',
    description: '',
    opening_hours: '',
    phone: '',
    website: '',
  });
  insertListing(db, { slug: 'pending-page', name: 'Pending Page', status: 'pending' });

  const index = await request(app).get('/sitemap.xml');
  assert.equal(index.status, 200);
  assert.match(index.text, /\/sitemap-au\.xml/);

  const country = await request(app).get('/sitemap-au.xml');
  assert.equal(country.status, 200);
  assert.match(country.text, /\/place\/rich-page/);
  assert.doesNotMatch(country.text, /thin-page/);
  assert.doesNotMatch(country.text, /pending-page/);
});

test('the page sitemap lists the contact page', async (t) => {
  const { app, close } = makeApp();
  t.after(close);

  const res = await request(app).get('/sitemap-pages.xml');
  assert.equal(res.status, 200);
  assert.match(res.text, /<loc>https:\/\/kindnessnearme\.org\/contact<\/loc>/);
  assert.match(res.text, /<loc>https:\/\/kindnessnearme\.org\/privacy<\/loc>/);
});

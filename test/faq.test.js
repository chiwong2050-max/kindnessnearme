'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');

const { makeApp, insertListing } = require('./helpers');

/** Pull every JSON-LD block out of a page and parse it. */
function jsonLdBlocks(html) {
  const blocks = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
  return blocks.map((match) => JSON.parse(match[1]));
}

test('the FAQ page answers real questions with matching FAQPage data', async (t) => {
  const { app, close } = makeApp();
  t.after(close);

  const res = await request(app).get('/faq');
  assert.equal(res.status, 200);
  assert.match(res.text, /<h1>Frequently asked questions<\/h1>/);
  assert.match(res.text, /<link rel="canonical" href="https:\/\/kindnessnearme\.org\/faq">/);
  assert.match(res.text, /href="\/listing-policy"/);
  assert.match(res.text, /href="\/privacy"/);

  const faq = jsonLdBlocks(res.text).find((node) => node['@type'] === 'FAQPage');
  assert.ok(faq, '/faq should include FAQPage JSON-LD');
  assert.ok(faq.mainEntity.length >= 6 && faq.mainEntity.length <= 8);
  for (const entry of faq.mainEntity) {
    assert.equal(entry['@type'], 'Question');
    assert.ok(entry.name);
    assert.equal(entry.acceptedAnswer['@type'], 'Answer');
    assert.ok(entry.acceptedAnswer.text);
    // The JSON-LD answer is the visible answer with the links stripped, never HTML.
    assert.doesNotMatch(entry.acceptedAnswer.text, /<[a-z]/i);
  }

  // The footer links to the FAQ page, and the page sitemap includes it.
  const home = await request(app).get('/');
  assert.match(home.text, /<a href="\/faq">FAQ<\/a>/);
  const sitemap = await request(app).get('/sitemap-pages.xml');
  assert.match(sitemap.text, /kindnessnearme\.org\/faq<\/loc>/);
});

test('the home page exposes WebSite with a SearchAction for the near search', async (t) => {
  const { app, close } = makeApp();
  t.after(close);

  const res = await request(app).get('/');
  const site = jsonLdBlocks(res.text).find((node) => node['@type'] === 'WebSite');
  assert.ok(site, 'the home page should include WebSite JSON-LD');
  assert.equal(site.name, 'KindnessNearMe');
  assert.equal(site.url, 'https://kindnessnearme.org/');
  assert.equal(site.potentialAction['@type'], 'SearchAction');
  assert.equal(
    site.potentialAction.target.urlTemplate,
    'https://kindnessnearme.org/near?q={search_term_string}'
  );
});

test('og:image and twitter:image always come with alt text', async (t) => {
  const { app, db, close } = makeApp();
  t.after(close);

  const place = insertListing(db, { slug: 'alt-place', name: 'Alt Place' });

  for (const path of ['/', '/near', '/about', '/faq', '/impact', `/place/${place.slug}`]) {
    const res = await request(app).get(path);
    assert.equal(res.status, 200, `${path} should return 200`);
    assert.match(res.text, /<meta property="og:image:alt" content="[^"]+">/, `${path} needs og:image:alt`);
    assert.match(res.text, /<meta name="twitter:image:alt" content="[^"]+">/, `${path} needs twitter:image:alt`);
  }
});

test('the impact meta description is a useful search-result length', async (t) => {
  const { app, close } = makeApp();
  t.after(close);

  const res = await request(app).get('/impact');
  const match = res.text.match(/<meta name="description" content="([^"]+)">/);
  assert.ok(match, 'impact should have a meta description');
  assert.ok(match[1].length >= 110 && match[1].length <= 155, `got ${match[1].length} chars`);
});

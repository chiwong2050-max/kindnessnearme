'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');

const { makeApp, insertListing } = require('./helpers');

test('home page renders the directory essentials and never asks for donations', async (t) => {
  const { app, close } = makeApp();
  t.after(close);

  const res = await request(app).get('/');

  assert.equal(res.status, 200);
  assert.match(res.text, /not a registered charity/);
  assert.match(res.text, /buymeacoffee\.com\/aussieloo\?ref=kindnessnearme/);
  assert.match(res.text, /Use at your own risk/);
  assert.match(res.text, /Terms/);
  // The four big home buttons.
  assert.match(res.text, /I want to help/);
  assert.match(res.text, /Near me/);
  assert.match(res.text, /Add a place or group/);
  assert.match(res.text, /Global impact/);
  // No charity donation framing anywhere on the page.
  assert.doesNotMatch(res.text, /make a donation|donate now|registered charity number/i);
});

test('every public page carries the charity line, the disclaimer and the support link', async (t) => {
  const { app, close } = makeApp();
  t.after(close);

  for (const path of ['/', '/help', '/near', '/impact', '/add', '/about', '/contact', '/terms', '/privacy']) {
    const res = await request(app).get(path);
    assert.equal(res.status, 200, `${path} should return 200`);
    assert.match(res.text, /not a registered charity/, `${path} should carry the charity line`);
    assert.match(res.text, /Use at your own risk/, `${path} should carry the disclaimer`);
    assert.match(res.text, /Support us/, `${path} should show the support link`);
  }
});

test('a matched hero title and a canonical URL are present', async (t) => {
  const { app, close } = makeApp();
  t.after(close);

  const res = await request(app).get('/');
  assert.match(res.text, /<link rel="canonical" href="https:\/\/kindnessnearme\.org\/">/);
  assert.match(res.text, /KindnessNearMe is a free community directory/);
});

test('the home page is worldwide rather than Melbourne-focused', async (t) => {
  const { app, db, close } = makeApp();
  t.after(close);

  insertListing(db, { name: 'Melbourne Community Kitchen', country: 'AU', suburb: 'Melbourne' });
  insertListing(db, { name: 'London Community Kitchen', country: 'GB', suburb: 'London' });

  const res = await request(app).get('/');
  assert.equal(res.status, 200);

  // The daily idea uses UTC, the same day for everyone.
  assert.match(res.text, /\(UTC\)/);
  assert.doesNotMatch(res.text, /Melbourne time/);

  // The featured section is worldwide, with no distance-from-Melbourne framing.
  assert.match(res.text, /Featured places around the world/);
  assert.doesNotMatch(res.text, /Places near Melbourne/);
  assert.doesNotMatch(res.text, /Distances are measured from central Melbourne/);

  // A mix of places across countries, not only places near one city.
  assert.match(res.text, /Melbourne Community Kitchen/);
  assert.match(res.text, /London Community Kitchen/);
});

test('the help page and the impact page describe a worldwide community directory', async (t) => {
  const { app, close } = makeApp();
  t.after(close);

  const help = await request(app).get('/help');
  assert.equal(help.status, 200);
  assert.match(help.text, /worldwide community directory/);
  assert.doesNotMatch(help.text, /Melbourne as\s+the first city focus/);
  assert.doesNotMatch(help.text, /Start in Australia/);

  const impact = await request(app).get('/impact');
  assert.equal(impact.status, 200);
  assert.match(impact.text, /\(UTC\)/);
  assert.doesNotMatch(impact.text, /Melbourne time/);
});

/** Count the visible words a crawler sees without running any JavaScript. */
function visibleWords(html) {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean).length;
}

test('the contact page is server-rendered with real, useful detail', async (t) => {
  const { app, close } = makeApp();
  t.after(close);

  const res = await request(app).get('/contact');
  assert.equal(res.status, 200);
  assert.match(res.text, /<h1>Contact<\/h1>/);

  // At least 150 words are present in the HTML the server sends, with no JS needed.
  assert.ok(visibleWords(res.text) >= 150, `contact page should have 150+ words, got ${visibleWords(res.text)}`);

  assert.match(res.text, /support@kindnessnearme\.org/);
  assert.match(res.text, /name of the place or group/i);
  assert.match(res.text, /country/i);
  assert.match(res.text, /unsafe/i);
  // Links to Privacy, About and Terms.
  assert.match(res.text, /href="\/privacy"/);
  assert.match(res.text, /href="\/about"/);
  assert.match(res.text, /href="\/terms"/);
});

test('the privacy page has an AdSense-ready advertising and cookies section', async (t) => {
  const { app, close } = makeApp();
  t.after(close);

  const res = await request(app).get('/privacy');
  assert.equal(res.status, 200);

  assert.match(res.text, /<h2>Advertising and cookies<\/h2>/);
  assert.match(res.text, /Google AdSense/);
  assert.match(res.text, /adssettings\.google\.com/);
  assert.match(res.text, /aboutads\.info/);
  assert.match(res.text, /optout\.networkadvertising\.org/);
  assert.match(res.text, /policies\.google\.com\/technologies\/partner-sites/);
  assert.match(res.text, /Cookies and similar technologies/);
  assert.match(res.text, /EEA, UK and Switzerland/);
  assert.match(res.text, /support@kindnessnearme\.org/);
  assert.match(res.text, /Last updated/);

  // The old, now-inaccurate blanket claim is gone.
  assert.doesNotMatch(res.text, /We do not use advertising or tracking cookies/);
});

test('every public page has a share image, description and Twitter tags', async (t) => {
  const { app, db, close } = makeApp();
  t.after(close);

  insertListing(db, { slug: 'share-place', name: 'Share Place' });

  for (const path of ['/', '/near', '/about', '/help', '/impact', '/terms', '/privacy', '/contact']) {
    const res = await request(app).get(path);
    assert.equal(res.status, 200, `${path} should return 200`);

    // An absolute https image on this site, so shared links show a preview picture.
    assert.match(res.text, /<meta property="og:image" content="https:\/\/kindnessnearme\.org\/[^"]+">/, `${path} needs og:image`);
    assert.match(res.text, /<meta property="og:description" content="[^"]+">/, `${path} needs og:description`);
    assert.match(res.text, /<meta name="twitter:title" content="[^"]+">/, `${path} needs twitter:title`);
    assert.match(res.text, /<meta name="twitter:description" content="[^"]+">/, `${path} needs twitter:description`);
    assert.match(res.text, /<meta name="twitter:image" content="https:\/\/kindnessnearme\.org\/[^"]+">/, `${path} needs twitter:image`);

    // The existing tags are kept, and og:description is never duplicated.
    assert.match(res.text, /<meta property="og:url" content="https:\/\/kindnessnearme\.org/);
    assert.equal((res.text.match(/property="og:description"/g) || []).length, 1, `${path} must have exactly one og:description`);
  }
});

test('a listing with its own photo keeps that photo as the share image', async (t) => {
  const { app, db, close } = makeApp();
  t.after(close);

  insertListing(db, {
    slug: 'photo-place',
    name: 'Photo Place',
    photo_url: 'https://media.example.org/share.jpg',
  });
  const res = await request(app).get('/place/photo-place');

  assert.equal(res.status, 200);
  assert.match(res.text, /property="og:image" content="https:\/\/media\.example\.org\/share\.jpg"/);
  assert.match(res.text, /name="twitter:image" content="https:\/\/media\.example\.org\/share\.jpg"/);
});

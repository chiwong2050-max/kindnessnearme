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

  for (const path of ['/', '/help', '/near', '/impact', '/add', '/about', '/terms', '/privacy']) {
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

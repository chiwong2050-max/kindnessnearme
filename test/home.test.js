'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');

const { makeApp } = require('./helpers');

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

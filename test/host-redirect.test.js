'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');

const { makeApp } = require('./helpers');

test('a request to the .com host is 301-redirected to the same path on .org', async (t) => {
  const { app, close } = makeApp();
  t.after(close);

  const res = await request(app).get('/help?type=food_bank').set('Host', 'kindnessnearme.com');
  assert.equal(res.status, 301);
  assert.equal(res.headers.location, 'https://kindnessnearme.org/help?type=food_bank');
});

test('the www .com host also redirects', async (t) => {
  const { app, close } = makeApp();
  t.after(close);

  const res = await request(app).get('/near').set('Host', 'www.kindnessnearme.com');
  assert.equal(res.status, 301);
  assert.equal(res.headers.location, 'https://kindnessnearme.org/near');
});

test('the canonical host and local development hosts are not redirected', async (t) => {
  const { app, close } = makeApp();
  t.after(close);

  const org = await request(app).get('/').set('Host', 'kindnessnearme.org');
  assert.equal(org.status, 200);

  const local = await request(app).get('/').set('Host', 'localhost:3000');
  assert.equal(local.status, 200);

  const ip = await request(app).get('/').set('Host', '127.0.0.1:3000');
  assert.equal(ip.status, 200);
});

test('canonical URLs always point at the .org address', async (t) => {
  const { app, close } = makeApp();
  t.after(close);

  const res = await request(app).get('/near');
  assert.match(res.text, /<link rel="canonical" href="https:\/\/kindnessnearme\.org\/near">/);
});

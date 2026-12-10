'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');

const { makeApp } = require('./helpers');

const DAILY_LIMIT = Number(process.env.KINDNESS_TAPS_PER_DAY);

test('the kindness counter increments and is anonymous', async (t) => {
  const { app, db, close } = makeApp();
  t.after(close);

  const first = await request(app).post('/api/kindness').send({});
  assert.equal(first.status, 200);
  assert.equal(first.body.total, 1);

  const second = await request(app).post('/api/kindness').send({});
  assert.equal(second.body.total, 2);

  // Only the running total is stored, plus rate-limit data. No names, no taps feed.
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((row) => row.name);
  assert.deepEqual(tables.filter((name) => name.startsWith('kindness')).sort(), ['kindness_counter', 'kindness_rate']);

  const counter = db.prepare('SELECT * FROM kindness_counter WHERE id = 1').get();
  assert.equal(counter.total, 2);
  assert.deepEqual(Object.keys(counter).sort(), ['id', 'total', 'updated_at']);

  const rate = db.prepare('SELECT * FROM kindness_rate').all();
  assert.equal(rate.length, 1);
  assert.equal(rate[0].count, 2);
  // The rate row stores a hash, never a raw IP address.
  assert.doesNotMatch(rate[0].ip_hash, /^(\d{1,3}\.){3}\d{1,3}$/);
});

test('the counter is rate limited per device per day', async (t) => {
  const { app, db, close } = makeApp();
  t.after(close);

  let accepted = 0;
  let blocked = 0;
  for (let i = 0; i < DAILY_LIMIT + 3; i += 1) {
    const res = await request(app).post('/api/kindness').send({});
    if (res.status === 200) accepted += 1;
    else if (res.status === 429) blocked += 1;
  }

  assert.equal(accepted, DAILY_LIMIT);
  assert.equal(blocked, 3);
  assert.equal(db.prepare('SELECT total FROM kindness_counter WHERE id = 1').get().total, DAILY_LIMIT);
});

test('the impact page explains that the number is a celebration, not a statistic', async (t) => {
  const { app, close } = makeApp();
  t.after(close);

  const res = await request(app).get('/impact');
  assert.equal(res.status, 200);
  assert.match(res.text, /shared celebration/);
  assert.match(res.text, /not an official charity statistic/);
  assert.match(res.text, /id="kindness-tap"/);
});

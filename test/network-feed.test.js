'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const request = require('supertest');

const { makeApp } = require('./helpers');
const networkFeed = require('../src/lib/networkFeed');

// helpers.js pins NETWORK_FEED_URL to 'off' so the rest of the suite is
// hermetic. These tests opt back in with a local feed server.

const GOOD_FEED = {
  sites: {
    'kindnessnearme.org': {
      n: 'KindnessNearMe',
      cluster: 'Community, events & help',
      sisters: [
        { d: 'aushelphub.com', n: 'AusHelpHub', p: 'Government payments, disability and financial help explained.', u: 'https://aushelphub.com/' },
        { d: 'opencare.help', n: 'OpenCare.help', p: 'Find free and low-cost help near you.', u: 'https://opencare.help/' },
        { d: 'neighborlocal.community', n: 'LocalHive', p: 'Meet nearby people, join local groups and small local events.', u: 'https://neighborlocal.community/' },
        { d: 'localeventfinder.community', n: 'EventBeacon', p: 'Find local events: markets, classes, meetups and music.', u: 'https://localeventfinder.community/' },
      ],
    },
  },
  aliases: { 'kindnessnearme.com': 'kindnessnearme.org' },
};

test('appsFromFeed resolves the alias and drops self, blocked and unusable entries', () => {
  const feed = {
    sites: {
      'kindnessnearme.org': {
        n: 'KindnessNearMe',
        sisters: [
          { d: 'aushelphub.com', n: 'AusHelpHub', p: 'Government payments, disability and financial help explained.' },
          { d: 'kindnessnearme.org', n: 'Self', p: 'The site itself must never be listed.' },
          { d: 'kindnessnearme.com', n: 'Alias self', p: 'Alias of this site, also never listed.' },
          { d: 'www.kindnessnearme.org', n: 'WWW self', p: 'Also this site.' },
          { d: 'listenaudio.app', n: 'Banned', p: 'AdSense review host, never linked.' },
          { d: 'neighborlocal.com', n: 'Banned too', p: 'Parked domain, never linked.' },
          { d: 'not a host', n: 'Junk', p: 'Not a hostname.' },
          { d: '', n: 'Empty', p: 'No host at all.' },
          { d: 'opencare.help', n: 'OpenCare.help', p: 'Find free and low-cost help near you.' },
        ],
      },
    },
    aliases: { 'kindnessnearme.com': 'kindnessnearme.org' },
  };

  // Asked as the .com alias, the .org list is what comes back.
  const apps = networkFeed.appsFromFeed(feed, 'kindnessnearme.com');
  assert.deepEqual(apps.map((app) => app.host), ['aushelphub.com', 'opencare.help']);
  assert.equal(apps[0].name, 'AusHelpHub');
  assert.equal(apps[0].blurb, 'Government payments, disability and financial help explained.');
});

test('appsFromFeed never returns more than five apps', () => {
  const sisters = [1, 2, 3, 4, 5, 6, 7].map((i) => ({
    d: `sister${i}.example.org`,
    n: `Sister ${i}`,
    p: `Sister app number ${i}.`,
  }));
  const apps = networkFeed.appsFromFeed(
    { sites: { 'kindnessnearme.org': { sisters } }, aliases: {} },
    'kindnessnearme.org'
  );
  assert.equal(apps.length, 5);
});

test('the homepage renders the sister-app strip from the feed', async (t) => {
  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(GOOD_FEED));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));

  const previousUrl = process.env.NETWORK_FEED_URL;
  process.env.NETWORK_FEED_URL = `http://127.0.0.1:${server.address().port}/network.json`;
  networkFeed.resetCache();
  t.after(() => {
    process.env.NETWORK_FEED_URL = previousUrl;
    networkFeed.resetCache();
  });

  const { app, close } = makeApp();
  t.after(close);

  const res = await request(app).get('/');
  assert.equal(res.status, 200);

  // One strip, headed correctly, with the feed apps and their descriptions.
  assert.match(res.text, /More helpful apps from us/);
  assert.equal((res.text.match(/class="footer-apps"/g) || []).length, 1);
  assert.match(res.text, /href="https:\/\/aushelphub\.com\/\?utm_source=kindnessnearme\.org"/);
  assert.match(res.text, /href="https:\/\/opencare\.help\/\?utm_source=kindnessnearme\.org"/);
  assert.match(res.text, /Government payments, disability and financial help explained\./);
  assert.match(res.text, /Find local events: markets, classes, meetups and music\./);

  // The strip never links the site to itself.
  assert.doesNotMatch(res.text, /href="https:\/\/(www\.)?kindnessnearme\.(org|com)\/\?utm_source=/);
});

test('the footer falls back to the hardcoded links when the feed is unavailable', async (t) => {
  const server = http.createServer((req, res) => {
    res.writeHead(500, { 'Content-Type': 'text/plain' });
    res.end('feed is down');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));

  const previousUrl = process.env.NETWORK_FEED_URL;
  process.env.NETWORK_FEED_URL = `http://127.0.0.1:${server.address().port}/network.json`;
  networkFeed.resetCache();
  t.after(() => {
    process.env.NETWORK_FEED_URL = previousUrl;
    networkFeed.resetCache();
  });

  const { app, close } = makeApp();
  t.after(close);

  const res = await request(app).get('/');
  assert.equal(res.status, 200);
  assert.match(res.text, /More helpful apps from us/);
  assert.match(res.text, /href="https:\/\/dealpass\.app\/\?utm_source=kindnessnearme\.org"/);
  assert.match(res.text, /Free local deals from nearby businesses, shown on your phone\./);
  assert.doesNotMatch(res.text, /href="https:\/\/aushelphub\.com\//);
});

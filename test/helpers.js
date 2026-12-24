'use strict';

process.env.NODE_ENV = process.env.NODE_ENV || 'test';
process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'test-session-secret';
process.env.ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'test-admin-password';
process.env.SITE_ORIGIN = process.env.SITE_ORIGIN || 'https://kindnessnearme.org';
process.env.KINDNESS_TAPS_PER_DAY = process.env.KINDNESS_TAPS_PER_DAY || '5';
// Keep the suite off the network: the footer falls back to the hardcoded links.
process.env.NETWORK_FEED_URL = process.env.NETWORK_FEED_URL || 'off';

const { createApp } = require('../src/app');
const { openDatabase } = require('../src/db');

/** Build an isolated app on an in-memory database. Nothing is written to disk. */
function makeApp(options = {}) {
  const db = openDatabase(':memory:');
  const app = createApp({ db, seedSamples: false, ...options });
  return { app, db, close: () => db.close() };
}

let counter = 0;

/** Insert a listing directly (bypassing the form) for test setup. */
function insertListing(db, overrides = {}) {
  const api = require('../src/db');
  counter += 1;
  const base = {
    slug: `test-place-${counter}`,
    name: `Test Place ${counter}`,
    type: 'community_meal',
    description: 'A description that is long enough to count as real detail for a test listing.',
    address: '10 Test Street',
    suburb: 'Melbourne',
    state: 'VIC',
    postcode: '3000',
    country: 'AU',
    lat: -37.8136 + counter * 0.01,
    lng: 144.9631 + counter * 0.01,
    opening_hours: 'Mon-Fri 9am-5pm',
    phone: '03 0000 0000',
    website: 'https://example.org/test',
    source: 'test source',
    source_url: 'https://example.org/test',
    source_id: `test-${counter}`,
    licence: 'CC BY 4.0',
    credit: 'Test credit line for a test listing',
    status: 'published',
    claimed: 0,
    last_updated: '2026-01-01',
  };
  const row = { ...base, ...overrides };
  const id = api.insertListing(db, row);
  return api.getById(db, id);
}

module.exports = { makeApp, insertListing };

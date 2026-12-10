'use strict';

/**
 * Bundled Australian suburb/postcode centroid lookup.
 *
 * Data file: src/data/au-locations.csv (postcode,state,locality,lat,lng).
 * Derived from the free, community-sourced "Australian Post Codes" dataset
 * (github.com/matthewproctor/australianpostcodes). No paid API and no network
 * calls are needed at runtime: the centroid list ships with the app.
 */
const fs = require('fs');
const path = require('path');
const { parseCsv } = require('./csv');

const DEFAULT_FILE = path.join(__dirname, '..', 'data', 'au-locations.csv');

function normSuburb(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function normState(value) {
  return String(value || '').toUpperCase().trim().slice(0, 3);
}

function normPostcode(value) {
  return String(value || '').replace(/\D/g, '').slice(0, 4);
}

/**
 * Load and index the bundled centroid list.
 * @param {string} [file] override path (also honours the AU_LOCATIONS_FILE env var)
 */
function loadAuLocations(file) {
  const target = file || process.env.AU_LOCATIONS_FILE || DEFAULT_FILE;
  const text = fs.readFileSync(target, 'utf8');
  const rows = parseCsv(text);

  const byPostcodeSuburb = new Map();
  const byStateSuburb = new Map();
  const postcodeAgg = new Map();

  for (const row of rows) {
    const postcode = normPostcode(row.postcode);
    const state = normState(row.state);
    const suburb = normSuburb(row.locality);
    const lat = Number(row.lat);
    const lng = Number(row.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;

    if (postcode && suburb) byPostcodeSuburb.set(`${postcode}|${state}|${suburb}`, { lat, lng });
    if (suburb) byStateSuburb.set(`${state}|${suburb}`, { lat, lng });
    if (postcode) {
      const agg = postcodeAgg.get(postcode) || { latSum: 0, lngSum: 0, count: 0 };
      agg.latSum += lat;
      agg.lngSum += lng;
      agg.count += 1;
      postcodeAgg.set(postcode, agg);
    }
  }

  const byPostcode = new Map();
  for (const [postcode, agg] of postcodeAgg) {
    byPostcode.set(postcode, { lat: agg.latSum / agg.count, lng: agg.lngSum / agg.count });
  }

  return { byPostcode, byPostcodeSuburb, byStateSuburb, rows: rows.length };
}

/**
 * Best approximate centroid for a place, trying (postcode+suburb), then
 * postcode, then (state+suburb). Returns null when nothing matches.
 */
function approxCoord(lookup, { suburb, state, postcode } = {}) {
  const pc = normPostcode(postcode);
  const st = normState(state);
  const sb = normSuburb(suburb);

  if (pc && sb) {
    const hit = lookup.byPostcodeSuburb.get(`${pc}|${st}|${sb}`);
    if (hit) return { lat: hit.lat, lng: hit.lng, match: 'postcode+suburb' };
  }
  if (pc) {
    const hit = lookup.byPostcode.get(pc);
    if (hit) return { lat: hit.lat, lng: hit.lng, match: 'postcode' };
  }
  if (sb) {
    const hit = lookup.byStateSuburb.get(`${st}|${sb}`);
    if (hit) return { lat: hit.lat, lng: hit.lng, match: 'suburb+state' };
  }
  return null;
}

module.exports = {
  DEFAULT_FILE,
  loadAuLocations,
  approxCoord,
  normSuburb,
  normState,
  normPostcode,
};

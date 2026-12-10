'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { makeApp } = require('./helpers');
const { importRecords } = require('../src/lib/import');
const osm = require('../scripts/import-osm');
const acnc = require('../scripts/import-acnc');

const VIC = { lat: -37.8136, lng: 144.9631 };
const SYDNEY = { lat: -33.8688, lng: 151.2093 };
const IMPORT_DATE = '2026-01-01';
const OSM_CREDIT = 'Data \u00A9 OpenStreetMap contributors, ODbL 1.0 - imported 2026-01-01';

function countRows(db) {
  return db.prepare('SELECT COUNT(*) AS total FROM listings').get().total;
}

function feature(id, tags, lat, lng) {
  return {
    type: 'Feature',
    id,
    properties: { ...tags },
    geometry: { type: 'Point', coordinates: [lng, lat] },
  };
}

/** A VIC food bank, a nursing home, and a place in Sydney. */
function osmElements() {
  return [
    osm.featureToElement(feature('node/1001', {
      amenity: 'social_facility',
      social_facility: 'food_bank',
      name: 'Brunswick Food Bank',
      'addr:suburb': 'Brunswick',
    }, VIC.lat, VIC.lng)),
    osm.featureToElement(feature('node/1002', {
      amenity: 'social_facility',
      social_facility: 'nursing_home',
      name: 'Sunrise Nursing Home',
    }, VIC.lat, VIC.lng)),
    osm.featureToElement(feature('node/1003', {
      amenity: 'community_centre',
      name: 'Sydney Community Centre',
    }, SYDNEY.lat, SYDNEY.lng)),
  ].filter(Boolean);
}

/* ------------------------------------------------------------------ */
/* OSM importer                                                        */
/* ------------------------------------------------------------------ */

test('the OSM importer skips a nursing home and a place outside Victoria', () => {
  const records = osm.buildRecords(osmElements(), { state: 'VIC', date: IMPORT_DATE });

  assert.deepEqual(records.map((r) => r.name), ['Brunswick Food Bank']);
  assert.equal(records[0].source, 'openstreetmap');
  assert.equal(records[0].source_id, 'node/1001');
  assert.equal(records[0].type, 'food_bank');
  assert.equal(records[0].source_url, 'https://www.openstreetmap.org/node/1001');
  assert.equal(records[0].licence, osm.LICENCE);
  assert.equal(records[0].credit, OSM_CREDIT);
});

test('a Victorian food bank is imported with the live source id format', (t) => {
  const { db, close } = makeApp();
  t.after(close);

  const report = importRecords(
    db,
    osm.buildRecords(osmElements(), { state: 'VIC', date: IMPORT_DATE }),
    osm.IMPORT_OPTIONS,
  );

  assert.equal(report.created, 1);
  const row = db.prepare("SELECT * FROM listings WHERE source = 'openstreetmap'").get();
  assert.ok(row, 'the food bank should have been inserted');
  assert.equal(row.source_id, 'node/1001');
  assert.equal(row.type, 'food_bank');
  assert.equal(row.state, 'VIC');
  assert.equal(row.status, 'published');
  assert.equal(row.credit, OSM_CREDIT);
});

test('re-running the OSM import changes no source, source_id or coordinates', (t) => {
  const { db, close } = makeApp();
  t.after(close);

  const records = osm.buildRecords(osmElements(), { state: 'VIC', date: IMPORT_DATE });
  importRecords(db, records, osm.IMPORT_OPTIONS);
  const before = db.prepare("SELECT * FROM listings WHERE source = 'openstreetmap'").get();

  // Second run: same identity, but the coordinates have moved.
  const moved = records.map((r) => ({ ...r, lat: r.lat + 0.02, lng: r.lng + 0.02, opening_hours: 'Mon-Fri 9-5' }));
  const report = importRecords(db, moved, osm.IMPORT_OPTIONS);

  assert.equal(report.created, 0, 'a re-run must not insert a duplicate');
  assert.equal(report.updated, 1, 'an allowed field such as opening hours may still refresh');

  const after = db.prepare("SELECT * FROM listings WHERE source = 'openstreetmap'").get();
  assert.equal(after.id, before.id);
  assert.equal(after.source, 'openstreetmap');
  assert.equal(after.source_id, before.source_id);
  assert.equal(after.lat, before.lat, 'coordinates that are already set must never move');
  assert.equal(after.lng, before.lng, 'coordinates that are already set must never move');
  assert.equal(after.opening_hours, 'Mon-Fri 9-5');
  assert.equal(countRows(db), 1);
});

test('the OSM importer leaves a same-name place from another source untouched', (t) => {
  const { db, close } = makeApp();
  t.after(close);

  db.prepare(
    'INSERT INTO listings (name, type, lat, lng, country, source, source_id, status) VALUES (?,?,?,?,?,?,?,?)'
  ).run('Same Name Place', 'charity', VIC.lat, VIC.lng, 'AU', 'City of Melbourne', 'melb-1', 'published');

  const element = osm.featureToElement(feature('node/2001', {
    amenity: 'community_centre',
    name: 'Same Name Place',
  }, VIC.lat + 0.0001, VIC.lng + 0.0001));

  const report = importRecords(
    db,
    osm.buildRecords([element], { state: 'VIC', date: IMPORT_DATE }),
    osm.IMPORT_OPTIONS,
  );

  assert.equal(report.created, 0);
  assert.equal(report.updated, 0);
  assert.equal(report.skipped, 1);
  assert.equal(countRows(db), 1, 'the other source row must not be duplicated or changed');

  const row = db.prepare("SELECT * FROM listings WHERE source = 'City of Melbourne'").get();
  assert.equal(row.source_id, 'melb-1');
  assert.equal(row.type, 'charity');
});

test('osmium-style ids are parsed into node/way/relation', () => {
  assert.deepEqual(osm.parseOsmId('node/123'), { osmType: 'node', osmId: '123' });
  assert.deepEqual(osm.parseOsmId('way/456'), { osmType: 'way', osmId: '456' });
  assert.deepEqual(osm.parseOsmId('relation/789'), { osmType: 'relation', osmId: '789' });
  assert.deepEqual(osm.parseOsmId('n12'), { osmType: 'node', osmId: '12' });
  assert.deepEqual(osm.parseOsmId('w34'), { osmType: 'way', osmId: '34' });
  assert.deepEqual(osm.parseOsmId('55', 'way'), { osmType: 'way', osmId: '55' });
});

test('a GeoJSON sequence line is understood (osmium export output)', () => {
  const line = '\u001e' + JSON.stringify({
    type: 'Feature',
    id: 'node/1001',
    properties: { amenity: 'community_centre', name: 'Brunswick Neighbourhood Centre' },
    geometry: { type: 'Point', coordinates: [VIC.lng, VIC.lat] },
  });

  const element = osm.featureToElement(osm.parseGeoJsonSeqLine(line));
  assert.equal(element.osmType, 'node');
  assert.equal(element.osmId, '1001');

  const elements = osm.elementsFromGeoJsonSeqText(`${line}\n\n`);
  assert.equal(elements.length, 1);
});

test('the OSM importer reads a .geojsonseq file from a path', async (t) => {
  const file = path.join(os.tmpdir(), `knm-osm-${process.pid}-${Date.now()}.geojsonseq`);
  fs.writeFileSync(file, `${JSON.stringify({
    type: 'Feature',
    id: 'node/1001',
    properties: { amenity: 'social_facility', social_facility: 'food_bank', name: 'Brunswick Food Bank' },
    geometry: { type: 'Point', coordinates: [VIC.lng, VIC.lat] },
  })}\n`);
  t.after(() => fs.rmSync(file, { force: true }));

  const elements = await osm.loadElements(file);
  const records = osm.buildRecords(elements, { state: 'VIC', date: IMPORT_DATE });

  assert.equal(records.length, 1);
  assert.equal(records[0].source_id, 'node/1001');
});

/* ------------------------------------------------------------------ */
/* ACNC importer                                                       */
/* ------------------------------------------------------------------ */

function acncRow(overrides = {}) {
  return {
    abn: '11111111111',
    charity_name: 'Brunswick Community Care',
    charity_size: 'Medium',
    website: 'https://example.org/care',
    state: 'VIC',
    town_city: 'Brunswick',
    postcode: '3056',
    address_line_1: '1 Hope Street',
    charity_purpose: 'Advancing social or public welfare',
    ...overrides,
  };
}

test('the ACNC importer keeps only Victorian social-welfare charities', () => {
  const built = acnc.buildRecords([
    acncRow(),
    acncRow({ abn: '2', state: 'NSW' }),
    acncRow({ abn: '3', charity_purpose: 'Advancing education' }),
    acncRow({ abn: '4', charity_name: 'Sunrise Aged Care' }),
    acncRow({ abn: '5', charity_size: 'Small' }),
    acncRow({ abn: '6', website: '' }),
  ], { state: 'VIC' });

  assert.equal(built.records.length, 1);
  assert.equal(built.skipped, 5);
  assert.equal(built.records[0].name, 'Brunswick Community Care');
  assert.equal(built.records[0].source, 'ACNC');
  assert.equal(built.records[0].source_id, '11111111111');
  assert.equal(built.records[0].state, 'VIC');
});

test('the ACNC importer matches social welfare by the purpose column, not loose words', () => {
  // The purpose column is not the exact ACNC social-welfare purpose.
  const loosePurpose = acnc.buildRecords([
    acncRow({ abn: '9', charity_purpose: 'Advancing health and welfare services' }),
  ], { state: 'VIC' });
  assert.equal(loosePurpose.records.length, 0);

  // "Welfare" appears in the name, but the purpose column says otherwise.
  const looseName = acnc.buildRecords([
    acncRow({ abn: '10', charity_name: 'Welfare Community Services', charity_purpose: 'Advancing education' }),
  ], { state: 'VIC' });
  assert.equal(looseName.records.length, 0);
});

test('a Victorian ACNC charity is imported and a re-run keeps its identity', (t) => {
  const { db, close } = makeApp();
  t.after(close);

  const records = acnc.buildRecords([acncRow()], { state: 'VIC' }).records;
  const report = importRecords(db, records, acnc.IMPORT_OPTIONS);

  assert.equal(report.created, 1);
  const row = db.prepare("SELECT * FROM listings WHERE source = 'ACNC'").get();
  assert.equal(row.source_id, '11111111111');
  assert.equal(row.website, 'https://example.org/care');

  const rerun = importRecords(db, records, acnc.IMPORT_OPTIONS);
  assert.equal(rerun.created, 0);
  assert.equal(countRows(db), 1);
  const after = db.prepare("SELECT * FROM listings WHERE source = 'ACNC'").get();
  assert.equal(after.id, row.id);
  assert.equal(after.source, 'ACNC');
  assert.equal(after.source_id, '11111111111');
});

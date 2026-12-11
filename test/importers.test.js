'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { makeApp } = require('./helpers');
const { importRecords } = require('../src/lib/import');
const { parseCsv } = require('../src/lib/csv');
const osm = require('../scripts/import-osm');
const acnc = require('../scripts/import-acnc');

const MELBOURNE = { lat: -37.8136, lng: 144.9631 };
const SYDNEY = { lat: -33.8688, lng: 151.2093 };
const COROWA_NSW = { lat: -35.99, lng: 146.38 };
const CANBERRA = { lat: -35.28, lng: 149.13 };

const OSM_CREDIT = '\u00A9 OpenStreetMap contributors. Map data available under the ' +
  'Open Database Licence: https://www.openstreetmap.org/copyright';
const ACNC_CREDIT = 'Australian Charities and Not-for-profits Commission, Australian Government, ' +
  'ACNC Register of Australian charities, sourced 2 December 2026, ' +
  'https://data.gov.au/data/dataset/acnc-register, licensed under Creative Commons ' +
  'Attribution 3.0 Australia (CC BY 3.0 AU).';

/**
 * A simplified Victoria outline: the Murray as the northern border, down to the
 * coast. Coarse, but it keeps Melbourne in and Corowa (NSW) and Canberra (ACT)
 * out - which is exactly what the old bounding box failed to do.
 */
const VIC_POLYGON = [
  [141.0, -34.0], [142.0, -34.3], [143.6, -34.75], [144.75, -36.13],
  [146.0, -36.05], [146.9, -36.1], [147.5, -36.4], [148.2, -36.9],
  [149.0, -37.2], [149.98, -37.5], [149.98, -38.5], [147.5, -38.7],
  [146.5, -38.8], [145.5, -38.5], [144.7, -38.4], [143.5, -38.7],
  [141.0, -38.05],
];

const VIC_BOUNDARY_GEOJSON = {
  type: 'FeatureCollection',
  features: [{
    type: 'Feature',
    properties: { name: 'Victoria (simplified test boundary)' },
    geometry: { type: 'Polygon', coordinates: [VIC_POLYGON] },
  }],
};

const VIC_BOUNDARY = osm.polygonsFromGeoJson(VIC_BOUNDARY_GEOJSON);

/** A tiny, deterministic centroid lookup for the ACNC boundary test. */
const STUB_LOOKUP = {
  byPostcodeSuburb: new Map([
    ['3056|VIC|brunswick', { lat: MELBOURNE.lat, lng: MELBOURNE.lng }],
    ['3000|VIC|outsideville', { lat: SYDNEY.lat, lng: SYDNEY.lng }],
  ]),
  byPostcode: new Map(),
  byStateSuburb: new Map(),
};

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
    }, MELBOURNE.lat, MELBOURNE.lng)),
    osm.featureToElement(feature('node/1002', {
      amenity: 'social_facility',
      social_facility: 'nursing_home',
      name: 'Sunrise Nursing Home',
    }, MELBOURNE.lat, MELBOURNE.lng)),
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
  const records = osm.buildRecords(osmElements(), { state: 'VIC', boundary: VIC_BOUNDARY });

  assert.deepEqual(records.map((r) => r.name), ['Brunswick Food Bank']);
  assert.equal(records[0].source, 'openstreetmap');
  assert.equal(records[0].source_id, 'node/1001');
  assert.equal(records[0].type, 'food_bank');
  assert.equal(records[0].source_url, 'https://www.openstreetmap.org/node/1001');
  assert.equal(records[0].licence, 'ODbL 1.0');
  assert.equal(records[0].credit, OSM_CREDIT);
  assert.equal(records[0].licence, osm.LICENCE);
});

test('the Victoria boundary polygon keeps Melbourne and drops Corowa and Canberra', (t) => {
  const file = path.join(os.tmpdir(), `knm-vic-${process.pid}-${Date.now()}.geojson`);
  fs.writeFileSync(file, JSON.stringify(VIC_BOUNDARY_GEOJSON));
  t.after(() => fs.rmSync(file, { force: true }));

  const boundary = osm.loadBoundary(file);
  assert.equal(boundary.length, 1, 'the boundary file should yield one polygon');
  assert.equal(osm.inBoundary(MELBOURNE.lat, MELBOURNE.lng, boundary), true, 'Melbourne is inside Victoria');
  assert.equal(osm.inBoundary(COROWA_NSW.lat, COROWA_NSW.lng, boundary), false, 'Corowa (NSW) is outside Victoria');
  assert.equal(osm.inBoundary(CANBERRA.lat, CANBERRA.lng, boundary), false, 'Canberra (ACT) is outside Victoria');
});

test('the OSM importer imports nothing at all without a boundary', () => {
  // No rectangular fallback: a missing boundary must keep every place out.
  assert.equal(osm.buildRecords(osmElements(), { state: 'VIC' }).length, 0);
  assert.equal(osm.buildRecords(osmElements(), { state: 'VIC', boundary: [] }).length, 0);
});

test('sensitive services such as refuges and rehabilitation are never listed', () => {
  const sensitive = [
    { amenity: 'social_facility', social_facility: 'outreach', name: 'Community Outreach Service' },
    { amenity: 'social_facility', social_facility: 'welfare', name: 'Welfare Support Service' },
    { amenity: 'community_centre', name: 'Harbour Family Violence Refuge' },
    { amenity: 'community_centre', name: 'The Orange Door Centre' },
    { amenity: 'community_centre', name: 'Safe Steps Domestic Violence Service' },
    { amenity: 'community_centre', name: 'Kingsway Rehabilitation Centre' },
    { amenity: 'community_centre', name: 'Northside Detox Unit' },
    { amenity: 'community_centre', name: 'Rainbow Disability Accommodation' },
    { amenity: 'community_centre', name: 'Crisis Shelter' },
    { amenity: 'community_centre', name: "Women's Safe House" },
  ];

  for (const tags of sensitive) {
    assert.equal(osm.classify(tags), null, `must skip: ${tags.name}`);
  }

  // A plain community centre is still fine.
  assert.equal(osm.classify({ amenity: 'community_centre', name: 'Brunswick Community Centre' }), 'community_centre');
});

test('a social_facility with no subtype or an outreach/welfare subtype is skipped', () => {
  // The exact case: amenity=social_facility with NO social_facility value, and a
  // name that happens to contain "neighbourhood house".
  assert.equal(osm.classify({
    amenity: 'social_facility',
    name: 'Neighbourhood Houses - Buchan Outreach Centre',
  }), null);

  // A blank social_facility value is never listed, whatever the name says.
  assert.equal(osm.classify({ amenity: 'social_facility', name: 'Gippsland Community Support' }), null);
  // Explicit outreach / welfare subtypes are skipped too.
  assert.equal(osm.classify({ amenity: 'social_facility', social_facility: 'outreach', name: 'Community Hub' }), null);
  assert.equal(osm.classify({ amenity: 'social_facility', social_facility: 'welfare', name: 'Community Hub' }), null);
  // A genuine food bank under social_facility is still kept.
  assert.equal(osm.classify({ amenity: 'social_facility', social_facility: 'food_bank', name: 'Brunswick Food Bank' }), 'food_bank');
});

test('the OSM importer drops a social_facility outreach centre at build time', () => {
  const element = osm.featureToElement(feature('node/3001', {
    amenity: 'social_facility',
    name: 'Neighbourhood Houses - Buchan Outreach Centre',
  }, MELBOURNE.lat, MELBOURNE.lng));

  const records = osm.buildRecords([element], { state: 'VIC', boundary: VIC_BOUNDARY });
  assert.equal(records.length, 0);
});

test('a Victorian food bank is imported with the live source id format', (t) => {
  const { db, close } = makeApp();
  t.after(close);

  const report = importRecords(
    db,
    osm.buildRecords(osmElements(), { state: 'VIC', boundary: VIC_BOUNDARY }),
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

  const records = osm.buildRecords(osmElements(), { state: 'VIC', boundary: VIC_BOUNDARY });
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
  ).run('Same Name Place', 'charity', MELBOURNE.lat, MELBOURNE.lng, 'AU', 'City of Melbourne', 'melb-1', 'published');

  const element = osm.featureToElement(feature('node/2001', {
    amenity: 'community_centre',
    name: 'Same Name Place',
  }, MELBOURNE.lat + 0.0001, MELBOURNE.lng + 0.0001));

  const report = importRecords(
    db,
    osm.buildRecords([element], { state: 'VIC', boundary: VIC_BOUNDARY }),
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
    geometry: { type: 'Point', coordinates: [MELBOURNE.lng, MELBOURNE.lat] },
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
    geometry: { type: 'Point', coordinates: [MELBOURNE.lng, MELBOURNE.lat] },
  })}\n`);
  t.after(() => fs.rmSync(file, { force: true }));

  const elements = await osm.loadElements(file);
  const records = osm.buildRecords(elements, { state: 'VIC', boundary: VIC_BOUNDARY });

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
    advancing_social_or_public_welfare: 'Y',
    ...overrides,
  };
}

test('the ACNC importer keeps only Victorian social-welfare charities', () => {
  const built = acnc.buildRecords([
    acncRow(),
    acncRow({ abn: '2', state: 'NSW' }),
    acncRow({ abn: '3', advancing_social_or_public_welfare: '' }),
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
  assert.equal(built.records[0].licence, 'CC BY 3.0 AU');
  assert.equal(built.records[0].credit, ACNC_CREDIT);
});

test('the ACNC importer reads the welfare flag column, not loose words', () => {
  // The word "welfare" elsewhere is not the flag column.
  const looseName = acnc.buildRecords([
    acncRow({ abn: '9', charity_name: 'Welfare Community Services', advancing_social_or_public_welfare: '' }),
  ], { state: 'VIC' });
  assert.equal(looseName.records.length, 0);

  // A different subtype flagged "Y" does not make the row social welfare.
  const otherFlag = acnc.buildRecords([
    acncRow({ abn: '10', advancing_health: 'Y', advancing_social_or_public_welfare: '' }),
  ], { state: 'VIC' });
  assert.equal(otherFlag.records.length, 0);

  // Lower-case "y" is accepted, and the column name is matched loosely.
  const lowerY = acnc.buildRecords([
    acncRow({ abn: '11', advancing_social_or_public_welfare: 'y' }),
  ], { state: 'VIC' });
  assert.equal(lowerY.records.length, 1);
});

test('the ACNC importer reads the welfare flag from a sample CSV', () => {
  const csv = [
    'Charity Name,Charity Size,Website,State,Town/City,Postcode,Address Line 1,Advancing social or public welfare',
    'Brunswick Community Care,Medium,https://example.org/care,VIC,Brunswick,3056,1 Hope Street,Y',
    'Coburg Neighbourhood Pantry,Medium,https://example.org/coburg,VIC,Coburg,3058,2 Hope Street,',
    'Sydney Welfare Services,Medium,https://example.org/syd,NSW,Sydney,2000,3 Hope Street,Y',
  ].join('\n');

  const built = acnc.buildRecords(parseCsv(csv), { state: 'VIC' });

  assert.equal(built.records.length, 1);
  assert.equal(built.skipped, 2);
  assert.equal(built.records[0].name, 'Brunswick Community Care');
  assert.equal(built.records[0].state, 'VIC');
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
  assert.equal(row.credit, ACNC_CREDIT);

  const rerun = importRecords(db, records, acnc.IMPORT_OPTIONS);
  assert.equal(rerun.created, 0);
  assert.equal(countRows(db), 1);
  const after = db.prepare("SELECT * FROM listings WHERE source = 'ACNC'").get();
  assert.equal(after.id, row.id);
  assert.equal(after.source, 'ACNC');
  assert.equal(after.source_id, '11111111111');
});

test('the ACNC importer skips family-violence, outreach and sexual-assault services', () => {
  const built = acnc.buildRecords([
    acncRow({ abn: '21', charity_name: 'Intouch Multicultural Centre Against Family Violence' }),
    acncRow({ abn: '22', charity_name: 'Safe Steps Family Violence Response Centre Limited' }),
    acncRow({ abn: '23', charity_name: 'Northern Centre Against Sexual Assault' }),
    acncRow({ abn: '24', charity_name: 'Riverbend Community Outreach' }),
    acncRow({ abn: '25', charity_name: 'Gippsland Safe House' }),
  ], { state: 'VIC' });

  assert.equal(built.records.length, 0);
  assert.equal(built.skipped, 5);
});

test('the ACNC importer never rewrites an existing name or website', (t) => {
  const { db, close } = makeApp();
  t.after(close);

  // An existing row with the human spelling and the original http website.
  // It already carries every field an import could fill, including
  // last_updated, so there is genuinely nothing left to change.
  db.prepare(
    'INSERT INTO listings (slug, name, type, address, suburb, state, postcode, country, website, ' +
    'source, source_url, source_id, licence, credit, status, last_updated) ' +
    'VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)'
  ).run(
    'need-for-feed-australia-ltd', 'Need For Feed Australia Ltd', 'charity', '1 Hope Street',
    'Brunswick', 'VIC', '3056', 'AU', 'http://needforfeed.org',
    'ACNC', 'https://www.acnc.gov.au/charity/charities', '11111111111', 'CC BY 3.0 AU', ACNC_CREDIT,
    'published', '2026-12-02'
  );

  // The register shouts the name in upper case and uses https.
  const records = acnc.buildRecords([
    acncRow({ charity_name: 'NEED FOR FEED AUSTRALIA LTD', website: 'https://needforfeed.org' }),
  ], { state: 'VIC' }).records;

  const report = importRecords(db, records, acnc.IMPORT_OPTIONS);
  assert.equal(report.created, 0);
  assert.equal(report.updated, 0, 'an existing row must be left exactly as it is');

  const row = db.prepare("SELECT * FROM listings WHERE source = 'ACNC'").get();
  assert.equal(row.name, 'Need For Feed Australia Ltd');
  assert.equal(row.website, 'http://needforfeed.org');
});

test('the ACNC importer drops a charity geocoded outside Victoria', () => {
  const built = acnc.buildRecords([
    acncRow({ abn: '31', charity_name: 'Brunswick Community Care', town_city: 'Brunswick', postcode: '3056' }),
    acncRow({ abn: '32', charity_name: 'Boundary Error Charity', town_city: 'Outsideville', postcode: '3000' }),
  ], { state: 'VIC', boundary: VIC_BOUNDARY, lookup: STUB_LOOKUP });

  assert.equal(built.records.length, 1, 'only the in-state charity is kept');
  assert.equal(built.records[0].name, 'Brunswick Community Care');
  assert.equal(built.records[0].location_accuracy, 'approximate');
  assert.ok(Number.isFinite(built.records[0].lat));
  assert.ok(Number.isFinite(built.records[0].lng));
});

test('the ACNC importer needs the same Victoria boundary as the OSM importer', (t) => {
  assert.ok(acnc.resolveBoundary({}).error, 'no boundary env var must be refused');
  assert.ok(acnc.resolveBoundary({ STATE_BOUNDARY_GEOJSON: '/no/such/file.geojson' }).error);

  const file = path.join(os.tmpdir(), `knm-vic-acnc-${process.pid}-${Date.now()}.geojson`);
  fs.writeFileSync(file, JSON.stringify(VIC_BOUNDARY_GEOJSON));
  t.after(() => fs.rmSync(file, { force: true }));

  const resolved = acnc.resolveBoundary({ STATE_BOUNDARY_GEOJSON: file });
  assert.equal(resolved.boundary.length, 1);
  assert.equal(osm.inBoundary(MELBOURNE.lat, MELBOURNE.lng, resolved.boundary), true);
});

test('the ACNC importer builds the address from Address_Line_1, never Address_Type', () => {
  const built = acnc.buildRecords([
    acncRow({
      address_type: 'Business',
      address_line_1: '12 Smith Street',
      address_line_2: 'Level 3',
      address_line_3: 'Suite 4',
    }),
  ], { state: 'VIC' });

  assert.equal(built.records.length, 1);
  assert.equal(built.records[0].address, '12 Smith Street, Level 3, Suite 4');
  assert.ok(!/business/i.test(built.records[0].address), 'the Address_Type value must never be the address');
});

test('the ACNC importer drops a charity with a PO box or no street address', () => {
  const built = acnc.buildRecords([
    acncRow({ abn: '41', charity_name: 'Caring Hearts', address_line_1: 'PO Box 123' }),
    acncRow({ abn: '42', charity_name: 'Kind Souls', address_line_1: 'Locked Bag 7' }),
    acncRow({ abn: '43', charity_name: 'Good Works', address_line_1: '' }),
  ], { state: 'VIC' });

  assert.equal(built.records.length, 0);
  assert.equal(built.skipped, 3);
});

test('the ACNC importer skips women\u2019s, housing, homelessness and disability services', () => {
  const built = acnc.buildRecords([
    acncRow({ abn: '51', charity_name: "Elizabeth Morgan House Aboriginal Women's Services Inc" }),
    acncRow({ abn: '52', charity_name: "Women's Legal Service Victoria" }),
    acncRow({ abn: '53', charity_name: 'Wombat Housing Support Services Limited' }),
    acncRow({ abn: '54', charity_name: 'Summer Housing Impact SDA Trust' }),
    acncRow({ abn: '55', charity_name: 'Disability Housing Limited' }),
    acncRow({ abn: '56', charity_name: 'Southern Stay Disability Services Incorporated' }),
    acncRow({ abn: '57', charity_name: 'The Victorian Homeless Fund Ltd' }),
    acncRow({ abn: '58', charity_name: 'Alcohol and Drug Foundation Inc' }),
    acncRow({ abn: '59', charity_name: 'Action For More Independence & Dignity In Accommodation' }),
    acncRow({ abn: '60', charity_name: 'The Trustee for The Smith Family Trust' }),
  ], { state: 'VIC' });

  assert.equal(built.records.length, 0);
  assert.equal(built.skipped, 10);
});

test('the ACNC importer also skips a sensitive service named only in the purpose text', () => {
  const built = acnc.buildRecords([
    acncRow({ abn: '71', charity_name: 'Hopetoun Community Support', purpose: 'Family violence refuge services' }),
  ], { state: 'VIC' });

  assert.equal(built.records.length, 0);
  assert.equal(built.skipped, 1);
});

test('the ACNC importer title-cases an ALL-UPPERCASE name and keeps apostrophes right', () => {
  const built = acnc.buildRecords([
    acncRow({ abn: '61', charity_name: 'BRUNSWICK COMMUNITY CARE' }),
    acncRow({ abn: '62', charity_name: "ST MARY'S COMMUNITY KITCHEN" }),
  ], { state: 'VIC' });

  assert.equal(built.records.length, 2);
  assert.equal(built.records[0].name, 'Brunswick Community Care');
  assert.equal(built.records[1].name, "St Mary's Community Kitchen");
});

test('a re-run leaves an existing ACNC row byte-for-byte unchanged in every column', (t) => {
  const { db, close } = makeApp();
  t.after(close);

  // An existing row with an empty location_accuracy, exactly the shape the
  // copy run filled in on four live rows.
  db.prepare(
    'INSERT INTO listings (slug, name, type, address, suburb, state, postcode, country, website, ' +
    'source, source_url, source_id, licence, credit, status, location_accuracy, last_updated) ' +
    'VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)'
  ).run(
    'brunswick-community-care', 'Brunswick Community Care', 'community_centre', '1 Hope Street',
    'Brunswick', 'VIC', '3056', 'AU', 'https://example.org/care',
    'ACNC', 'https://www.acnc.gov.au/charity/charities', '11111111111', 'CC BY 3.0 AU', ACNC_CREDIT,
    'published', null, '2026-12-02'
  );
  const before = db.prepare("SELECT * FROM listings WHERE source = 'ACNC'").get();

  // The re-run would geocode the row, so its record carries lat/lng and a
  // location_accuracy the existing row does not have.
  const records = acnc.buildRecords([
    acncRow({ town_city: 'Brunswick', postcode: '3056' }),
  ], { state: 'VIC', boundary: VIC_BOUNDARY, lookup: STUB_LOOKUP }).records;
  assert.equal(records[0].location_accuracy, 'approximate');

  const report = importRecords(db, records, acnc.IMPORT_OPTIONS);
  assert.equal(report.created, 0);
  assert.equal(report.updated, 0);

  const after = db.prepare("SELECT * FROM listings WHERE source = 'ACNC'").get();
  assert.equal(after.location_accuracy, null, 'an empty column stays empty on an existing row');
  assert.equal(after.lat, null);
  assert.deepEqual(after, before, 'every column of an existing row is unchanged');
  assert.equal(countRows(db), 1);
});

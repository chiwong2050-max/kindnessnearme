'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');

const { makeApp, insertListing } = require('./helpers');

/** Pull every JSON-LD block out of a page and parse it. */
function jsonLdBlocks(html) {
  const blocks = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
  return blocks.map((match) => JSON.parse(match[1]));
}

function findByType(nodes, type) {
  return nodes.find((node) => {
    const value = node['@type'];
    return Array.isArray(value) ? value.includes(type) : value === type;
  });
}

test('every page carries a valid BreadcrumbList', async (t) => {
  const { app, db, close } = makeApp();
  t.after(close);

  const place = insertListing(db, { slug: 'kind-place', name: 'Kind Place' });

  const paths = ['/', '/help', '/near', '/add', '/impact', '/about', '/terms', '/privacy'];
  for (const path of paths) {
    const res = await request(app).get(path);
    assert.equal(res.status, 200, `${path} should render`);
    const nodes = jsonLdBlocks(res.text);
    const crumbs = findByType(nodes, 'BreadcrumbList');
    assert.ok(crumbs, `${path} should include a BreadcrumbList`);
    assert.equal(crumbs['@context'], 'https://schema.org');
    assert.ok(Array.isArray(crumbs.itemListElement) && crumbs.itemListElement.length >= 1);
    crumbs.itemListElement.forEach((item, index) => {
      assert.equal(item['@type'], 'ListItem');
      assert.equal(item.position, index + 1);
      assert.ok(item.name, 'each crumb needs a name');
    });
  }

  const placeRes = await request(app).get(`/place/${place.slug}`);
  assert.equal(placeRes.status, 200);
  const placeNodes = jsonLdBlocks(placeRes.text);
  const placeCrumbs = findByType(placeNodes, 'BreadcrumbList');
  assert.ok(placeCrumbs, 'a place page needs a BreadcrumbList');
  assert.ok(
    placeCrumbs.itemListElement.some((item) => item.name === 'Kind Place'),
    'the place name should appear in its breadcrumb'
  );
});

test('list pages expose an ItemList of real places', async (t) => {
  const { app, db, close } = makeApp();
  t.after(close);

  insertListing(db, { slug: 'listed-place', name: 'Listed Place', country: 'AU' });

  for (const path of ['/', '/help', '/near']) {
    const res = await request(app).get(path);
    assert.equal(res.status, 200);
    const list = findByType(jsonLdBlocks(res.text), 'ItemList');
    assert.ok(list, `${path} should include an ItemList`);
    assert.equal(list['@context'], 'https://schema.org');
    assert.ok(Array.isArray(list.itemListElement));
    assert.ok(
      list.itemListElement.some((item) => item.url && item.url.endsWith('/place/listed-place')),
      `${path} should link to the seeded place`
    );
  }
});

test('a place page exposes Place, and LocalBusiness for a business-like place', async (t) => {
  const { app, db, close } = makeApp();
  t.after(close);

  const meal = insertListing(db, { slug: 'meal-place', name: 'Meal Place', type: 'community_meal' });
  const shop = insertListing(db, { slug: 'op-shop', name: 'Op Shop', type: 'op_shop' });

  const mealNodes = jsonLdBlocks((await request(app).get(`/place/${meal.slug}`)).text);
  const mealPlace = findByType(mealNodes, 'Place');
  assert.ok(mealPlace, 'a place page needs a Place node');
  assert.equal(mealPlace.name, 'Meal Place');
  assert.ok(mealPlace.url.endsWith('/place/meal-place'));
  assert.equal(mealPlace.address['@type'], 'PostalAddress');
  assert.equal(mealPlace.geo['@type'], 'GeoCoordinates');

  const shopNodes = jsonLdBlocks((await request(app).get(`/place/${shop.slug}`)).text);
  const shopPlace = findByType(shopNodes, 'LocalBusiness');
  assert.ok(shopPlace, 'an op shop should be a LocalBusiness as well as a place');
  assert.ok(shopPlace['@type'].includes('Place'));
});

test('the About page exposes a FAQPage, and Impact exposes an Article', async (t) => {
  const { app, close } = makeApp();
  t.after(close);

  const about = findByType(jsonLdBlocks((await request(app).get('/about')).text), 'FAQPage');
  assert.ok(about, 'About should include a FAQPage');
  assert.ok(about.mainEntity.length >= 3);
  for (const entry of about.mainEntity) {
    assert.equal(entry['@type'], 'Question');
    assert.ok(entry.name);
    assert.equal(entry.acceptedAnswer['@type'], 'Answer');
    assert.ok(entry.acceptedAnswer.text);
  }

  const article = findByType(jsonLdBlocks((await request(app).get('/impact')).text), 'Article');
  assert.ok(article, 'Impact should include an Article');
  assert.ok(article.headline);
  assert.ok(article.datePublished);
  assert.equal(article.publisher.name, 'KindnessNearMe');
});

test('llms.txt describes the site and its key pages', async (t) => {
  const { app, close } = makeApp();
  t.after(close);

  const res = await request(app).get('/llms.txt');
  assert.equal(res.status, 200);
  assert.match(res.headers['content-type'], /text\/plain/);
  assert.match(res.text, /^# KindnessNearMe/m);
  assert.match(res.text, /kindnessnearme\.org\/help/);
  assert.match(res.text, /kindnessnearme\.org\/about/);
  assert.match(res.text, /not a registered charity/);
  // The site is described as worldwide, not focused on one city.
  assert.match(res.text, /worldwide/i);
  assert.match(res.text, /featured places around the world/i);
  assert.doesNotMatch(res.text, /Melbourne/);
});

test('robots.txt opens public pages to AI bots but keeps search, filter and API out', async (t) => {
  const { app, close } = makeApp();
  t.after(close);

  const res = await request(app).get('/robots.txt');
  assert.equal(res.status, 200);

  for (const bot of ['GPTBot', 'OAI-SearchBot', 'ClaudeBot', 'PerplexityBot', 'Google-Extended', 'Bingbot']) {
    assert.match(res.text, new RegExp(`User-agent: ${bot}`), `${bot} should be listed`);
  }

  assert.match(res.text, /Disallow: \/admin/);
  assert.match(res.text, /Disallow: \/api\//);
  assert.match(res.text, /Disallow: \/near\?/);
  assert.match(res.text, /Disallow: \/help\?/);
  assert.match(res.text, /Sitemap: https:\/\/kindnessnearme\.org\/sitemap\.xml/);
  assert.match(res.text, /Sitemap: https:\/\/kindnessnearme\.org\/sitemap-pages\.xml/);
});

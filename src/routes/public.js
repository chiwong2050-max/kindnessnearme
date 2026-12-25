'use strict';

const express = require('express');

const dbApi = require('../db');
const config = require('../config');
const { TYPES, typeLabel, REPORT_REASONS } = require('../lib/types');
const { sortByDistance, parseCoord } = require('../lib/geo');
const { searchPublished } = require('../lib/search');
const { todayIdea, ideaForDate } = require('../data/kindnessIdeas');
const { validateAddPlaceForm } = require('../lib/validate');
const { uniqueSlug } = require('../lib/slug');
const sd = require('../lib/structuredData');
const pieCards = require('../lib/pieCards');

const router = express.Router();

function metresAway(rows, lat, lng) {
  return sortByDistance(rows, lat, lng);
}

/** Human country name from the stored code, e.g. AU -> Australia. */
const regionName = (() => {
  try {
    const display = new Intl.DisplayNames(['en'], { type: 'region' });
    return (code) => display.of(String(code || '').toUpperCase()) || String(code || '').toUpperCase();
  } catch {
    return (code) => String(code || '').toUpperCase();
  }
})();

/** Keep a meta description within a sensible search-result length, ending on a word boundary. */
function clampDescription(text, max = 160) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max - 1);
  const at = cut.lastIndexOf(' ');
  const head = (at > 40 ? cut.slice(0, at) : cut).replace(/[\s,.;:&-]+$/, '');
  return `${head}.`;
}

/** Plain text from the small amount of inline HTML used in FAQ answers (for JSON-LD). */
function plainText(html) {
  return String(html || '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
}

/**
 * A place-page meta description built only from fields the page already shows:
 * "<Name> - <type> in <Suburb>, <STATE>: address <street>, phone <phone>,
 * opening hours. Map and nearby places."
 * When it is too long the address is shortened (never the suburb), so the
 * description always ends cleanly instead of being cut mid-sentence.
 */
function placeMetaDescription(listing, label, max = 160) {
  const type = (label || 'place').toLowerCase();
  const area = [listing.suburb, listing.state].filter(Boolean).join(', ');
  const country = listing.country ? regionName(listing.country) : '';
  const where = area || country;
  const tail = '. Map and nearby places.';

  const extras = [];
  if (listing.phone) extras.push(`phone ${listing.phone}`);
  if (listing.opening_hours) extras.push('opening hours');

  const build = (address, parts = extras) => {
    let text = `${listing.name} - ${type}${where ? ` in ${where}` : ''}`;
    if (address) text += `: address ${address}`;
    if (parts.length) text += `, ${parts.join(', ')}`;
    return `${text}${tail}`;
  };

  const address = String(listing.address || '').replace(/\s+/g, ' ').trim();
  if (!address) return clampDescription(build(''), max);
  if (build(address).length <= max) return build(address);

  // Too long: shorten the address. Bracketed asides go first, then leading
  // words, so the street part survives and the suburb is never dropped.
  const tidy = address.replace(/\s*\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim();
  if (tidy && build(tidy).length <= max) return build(tidy);

  const words = (tidy || address).split(' ').filter(Boolean);
  while (words.length > 2 && build(words.join(' ')).length > max) words.shift();
  if (build(words.join(' ')).length <= max) return build(words.join(' '));

  // Still too long: drop the optional details before cutting through a word.
  const parts = extras.slice();
  while (parts.length && build(words.join(' '), parts).length > max) parts.pop();
  return clampDescription(build(words.join(' '), parts), max);
}

/**
 * Featured places shown on the home page before anyone shares a location.
 * A round-robin across countries so the page shows a mix of places around the
 * world rather than only the places closest to one city.
 */
function defaultPreview(db, limit = 6) {
  const rows = dbApi.listPublished(db).filter(
    (row) => Number.isFinite(row.lat) && Number.isFinite(row.lng)
  );
  const byCountry = new Map();
  for (const row of rows) {
    const code = row.country || 'AU';
    if (!byCountry.has(code)) byCountry.set(code, []);
    byCountry.get(code).push(row);
  }
  const groups = [...byCountry.values()];
  const picked = [];
  for (let i = 0; picked.length < limit && groups.some((group) => group.length > i); i += 1) {
    for (const group of groups) {
      if (picked.length >= limit) break;
      if (group[i]) picked.push(group[i]);
    }
  }
  return picked;
}

/* ------------------------------- Home ------------------------------- */

/**
 * Homepage FAQ. The same array drives both the visible HTML on the page and the
 * FAQPage JSON-LD, so the two always match exactly. Wording is plain English and
 * only describes features that exist today.
 */
const HOME_FAQ = [
  {
    question: 'What is KindnessNearMe?',
    answer:
      'KindnessNearMe is a free, mobile-first directory and map of real places and groups where ' +
      'kindness already happens, such as food banks, community meals, op shops, community centres, ' +
      'neighbourhood houses, seniors\u2019 and loneliness programs, volunteer groups, charities and ' +
      'community cafes. It is a directory and a map, not a social network that matches strangers with each other.',
  },
  {
    question: 'Is KindnessNearMe a charity?',
    answer:
      config.CHARITY_LINE +
      ' It does not take donations. There is a small \u2615 Support us link in the footer to help ' +
      'cover hosting costs, which is a tip for upkeep, not a charity donation.',
  },
  {
    question: 'Is it free to use?',
    answer:
      'Yes. KindnessNearMe is free to use. There is no account system and no payment, and you do ' +
      'not need to give your name to use the map or the kindness counter.',
  },
  {
    question: 'How do I find places near me?',
    answer:
      'Open the Near me page and share your location, or type a town, city or postcode into the ' +
      'search box. You can filter results by the type of place you are looking for, such as a ' +
      'community meal, an op shop or a volunteer group. Results are sorted by distance in ' +
      'kilometres. Always check opening hours and details with the place directly before you rely on them.',
  },
  {
    question: 'How do I add a place or group?',
    answer:
      'Use the Add a place or group form. No account is needed. Please add real places only and ' +
      'anything you have checked. Every submission is saved as pending and checked by a moderator ' +
      'before it appears publicly, so the directory stays accurate and family-safe.',
  },
  {
    question: 'Is KindnessNearMe safe to use?',
    answer:
      'Yes. KindnessNearMe is family-friendly and does not include adult, dating, gambling or ' +
      'graphic content. It only lists public places and groups and never suggests visiting a ' +
      'stranger\u2019s home, giving a stranger a lift, or meeting people privately. For your own ' +
      'safety, always check details with the place directly and use your own judgment. If ' +
      'something looks wrong or unsafe, use the Contact page to tell us.',
  },
];

/**
 * /faq questions. Each answer is inline HTML for the visible page; the same
 * text without tags becomes the FAQPage JSON-LD, so the two always match.
 */
const FAQ_PAGE_FAQ = [
  {
    question: 'How do I find help nearby?',
    answer:
      'Open the <a href="/near">Near me</a> page and share your location, or type a town, city ' +
      'or postcode into the search box. You can also browse by type on the ' +
      '<a href="/help">I want to help</a> page. Results are sorted by distance, and each place ' +
      'has its own page with its address, opening hours (when we know them) and contact details. ' +
      'Always check details with the place before you go.',
  },
  {
    question: 'How do I add a place or group?',
    answer:
      'Use the <a href="/add">Add a place or group</a> form. No account is needed. Please add ' +
      'real places only, and only details you have checked. Every submission is saved as pending ' +
      'and reviewed by a moderator before it appears publicly.',
  },
  {
    question: 'How do I claim or correct a listing?',
    answer:
      'We do not have accounts or a claiming system. If a listing is yours, or something on it ' +
      'is wrong, <a href="/contact">contact us</a> with the place name, the page link and the ' +
      'detail that should change. A moderator checks corrections against the listing\u2019s ' +
      'source and updates or removes the page if needed.',
  },
  {
    question: 'How do I report a listing or another issue?',
    answer:
      'Each place page has a report button for wrong details, duplicates or something unsafe. ' +
      'You can also use the <a href="/contact">Contact page</a> for anything else, including a ' +
      'problem with the site itself. Reports are reviewed by a moderator, and you do not have ' +
      'to give your name.',
  },
  {
    question: 'What can\u2019t be listed on KindnessNearMe?',
    answer:
      'KindnessNearMe only lists real, lawful places and groups. We do not list adult or sexual ' +
      'services, gambling, tobacco or vapes, illegal drugs, weapons, counterfeit goods, hate or ' +
      'violent content, or anything illegal where the listing is located. The full list is on ' +
      'the <a href="/listing-policy">listing policy</a> page.',
  },
  {
    question: 'What does KindnessNearMe do with my location and data?',
    answer:
      'Your location is used in your browser to sort nearby results and is not stored by us. ' +
      'There are no accounts and we do not ask for your name. The kindness counter keeps only a ' +
      'running total and simple rate-limit data. Cookies, advertising and form submissions are ' +
      'explained on the <a href="/privacy">Privacy</a> page.',
  },
  {
    question: 'Is KindnessNearMe free, and is it a charity?',
    answer:
      'Yes, it is free to use, with no accounts and no payment. KindnessNearMe is a free ' +
      'community directory, not a registered charity, and it does not take donations. The small ' +
      'Support us link in the footer is a tip for hosting and upkeep. Read more on the ' +
      '<a href="/about">About</a> page.',
  },
];

router.get('/', (req, res) => {
  const db = req.app.locals.db;
  const preview = defaultPreview(db);
  res.render('home', {
    meta: {
      title: 'Kindness Near Me: Food Banks, Community Meals & Op Shops',
      description:
        'Find kindness near you: a free community directory of food banks, community meals, ' +
        'op shops and volunteer groups. Discover places where kindness happens nearby.',
      robots: 'index,follow',
      og: null,
    },
    structuredData: [
      sd.webSite({
        origin: config.SITE_ORIGIN,
        searchUrl: `${config.SITE_ORIGIN}/near?q={search_term_string}`,
      }),
      sd.breadcrumbsForPath('/', config.SITE_ORIGIN),
      sd.itemList({ name: 'Featured places around the world', origin: config.SITE_ORIGIN, items: preview }),
      sd.faqPage(HOME_FAQ),
    ],
    idea: todayIdea(),
    preview,
    types: TYPES,
    faq: HOME_FAQ,
  });
});



const HELP_FAQ = [
  {
    question: 'What types of places can I find on KindnessNearMe?',
    answer:
      'KindnessNearMe lists food banks, community meals, op shops, community centres, neighbourhood houses, seniors programs, volunteer groups, charities and community cafes where kindness already happens. Use the filter chips below to browse by type.',
  },
  {
    question: 'How do I find places near me?',
    answer:
      'Open the <a href="/near">Near me</a> page and share your location, or type a suburb or postcode into the search box. Results are sorted by distance, and each place has its own page with its address, opening hours and a map.',
  },
  {
    question: 'Is it free to use?',
    answer:
      'Yes. KindnessNearMe is free to use. There is no account system and no payment, and you do not need to give your name to use the map or the kindness counter.',
  },
  {
    question: 'How do I add a place or group?',
    answer:
      'Use the <a href="/add">Add a place or group</a> form. No account is needed. Please add real places only and any details you have checked. Every submission is saved as pending and checked by a moderator before it appears publicly.',
  },
]/* --------------------------- I want to help -------------------------- */
router.get('/help', (req, res) => {
  const db = req.app.locals.db;
  const type = TYPES.some((t) => t.value === req.query.type) ? req.query.type : '';
  const rows = dbApi.listPublished(db, { type: type || undefined, country: 'AU' });

  // A filtered view is its own page, so it gets its own canonical (and og:url)
  // instead of pointing every filter back at /help.
  if (type) res.locals.canonical = `${config.SITE_ORIGIN}/help?type=${encodeURIComponent(type)}`;

  res.render('help', {
    meta: {
      title: type
        ? `${typeLabel(type)} near you - ${config.SITE_NAME}`
        : `Urban choices: find kindness places near you - ${config.SITE_NAME}`,
      description: type
        ? `Browse ${typeLabel(type).toLowerCase()} places and groups in Australia, with addresses, opening hours, a map and ways to help near you.`
        : 'Find food banks, community meals, soup vans, op shops and community centres near ' +
          'you. Free directory with map and filters.',
      robots: 'index,follow',
      og: null,
    },
    structuredData: [
      sd.breadcrumbsForPath('/help', config.SITE_ORIGIN),
      sd.itemList({
        name: type ? `${typeLabel(type)} near you` : 'Places and groups where kindness happens',
        origin: config.SITE_ORIGIN,
        items: rows,
      }),
    ],
    types: TYPES,
    activeType: type,
    results: rows,
    total: rows.length,
    typeLabel,
  });
});

/* ------------------------------- Near me ----------------------------- */
router.get('/near', (req, res) => {
  const db = req.app.locals.db;
  const lat = parseCoord(req.query.lat, 90);
  const lng = parseCoord(req.query.lng, 180);
  const q = (req.query.q || '').trim();
  const type = TYPES.some((t) => t.value === req.query.type) ? req.query.type : '';

  let results = q ? searchPublished(db, { q, type: type || undefined, limit: 200 })
    : dbApi.listPublished(db, { type: type || undefined, limit: 500 });

  if (lat !== null && lng !== null) {
    results = metresAway(results, lat, lng);
  }

  res.render('near', {
    meta: {
      title: `Near me - ${config.SITE_NAME}`,
      description: 'Share your location, or type a suburb or postcode, to find nearby places where kindness happens.',
      robots: 'index,follow',
      og: null,
    },
    structuredData: [
      sd.breadcrumbsForPath('/near', config.SITE_ORIGIN),
      sd.itemList({
        name: type ? `${typeLabel(type)} near you` : 'Places near you',
        origin: config.SITE_ORIGIN,
        items: results,
      }),
    ],
    types: TYPES,
    activeType: type,
    results,
    origin: lat !== null && lng !== null ? { lat, lng } : null,
    q,
    defaultCenter: config.DEFAULT_CENTER,
    typeLabel,
    useMap: true,
    useNear: true,
  });
});

/* ------------- Vinnies op shops around Melbourne and Geelong ---------- */
const VINNIES_AREAS = [
  {
    key: 'melbourne',
    label: 'Melbourne',
    shortLabel: 'Melbourne CBD',
    center: config.DEFAULT_CENTER,
    radiusKm: 50,
  },
  {
    key: 'geelong',
    label: 'Geelong and North Geelong',
    shortLabel: 'Geelong',
    center: { lat: -38.1499, lng: 144.3617, label: 'Geelong, Australia' },
    radiusKm: 40,
  },
];

/**
 * Essendon North, using the suburb centre from OpenStreetMap. Imported Vinnies
 * rows usually have coordinates but no suburb, so for a suburb search like
 * "vinnies essendon north" the closest shops are worked out by distance from
 * here instead of a stored suburb name.
 */
const ESSENDON_NORTH = {
  label: 'Essendon North',
  center: { lat: -37.7385, lng: 144.9012, label: 'Essendon North, Victoria' },
  radiusKm: 8,
};

/**
 * Every published Vinnies op shop in Victoria. Most imported rows have
 * coordinates but no suburb, so distance from a city centre decides which
 * area a shop belongs to.
 */
function listVinniesVictoria(db) {
  return db.prepare(
    "SELECT * FROM listings WHERE status = 'published' AND name NOT LIKE '[SAMPLE]%' " +
    "AND country = 'AU' AND state = 'VIC' AND type = 'op_shop' " +
    "AND (name LIKE '%Vinnies%' OR name LIKE '%St Vincent de Paul%')"
  ).all();
}

/** The Vinnies op shops within an area radius, nearest first. */
function vinniesNear(rows, area) {
  return sortByDistance(rows, area.center.lat, area.center.lng)
    .filter((row) => row.distance_km !== null && row.distance_km <= area.radiusKm);
}

/** "street, suburb, state postcode" from whatever the listing really has. */
function listingAddress(listing) {
  return [listing.address, listing.suburb, listing.state, listing.postcode]
    .filter(Boolean).join(', ');
}

router.get('/vinnies-melbourne', (req, res) => {
  const db = req.app.locals.db;
  const all = listVinniesVictoria(db);
  const areas = VINNIES_AREAS.map((area) => ({ ...area, stores: vinniesNear(all, area) }));

  // One card per shop, even if two area radii ever overlap.
  const seen = new Set();
  const stores = [];
  for (const area of areas) {
    for (const store of area.stores) {
      if (seen.has(store.id)) continue;
      seen.add(store.id);
      stores.push(store);
    }
  }

  // The rest of Victoria: shops outside both radii, plus any listing that has
  // no coordinates yet. Sorted by town (then name) so the page covers the
  // whole state, not only the two city areas.
  const townOf = (row) => (row.suburb || '').trim() || row.name;
  const elsewhere = all
    .filter((row) => !seen.has(row.id))
    .sort((a, b) => townOf(a).localeCompare(townOf(b)) || String(a.name).localeCompare(String(b.name)));
  for (const store of elsewhere) stores.push(store);

  const melbourne = areas.find((area) => area.key === 'melbourne').stores;
  const geelong = areas.find((area) => area.key === 'geelong').stores;
  // The closest shop in each area, for the "nearest Vinnies" answer at the top
  // of the page and in the FAQ. Distances are from the area centre, not the
  // visitor, so the wording never claims otherwise.
  const nearestByArea = areas
    .map((area) => {
      const store = area.stores.find((row) => row.distance_km !== null) || null;
      if (!store) return null;
      return { key: area.key, label: area.shortLabel, store, address: listingAddress(store) };
    })
    .filter(Boolean);
  const withHours = stores.filter((store) => (store.opening_hours || '').trim()).length;
  const withPhone = stores.filter((store) => (store.phone || '').trim()).length;

  // Vinnies nearest to Essendon North, for the "vinnies essendon north" search.
  // Shown only when at least 3 real shops are within reach, so the page never
  // answers a suburb query with a thin or padded list.
  const essendonNorthAll = sortByDistance(all, ESSENDON_NORTH.center.lat, ESSENDON_NORTH.center.lng)
    .filter((row) => row.distance_km !== null && row.distance_km <= ESSENDON_NORTH.radiusKm);
  const essendonNorth = essendonNorthAll.length >= 3 ? essendonNorthAll : [];

  // Town names as they appear in the listings, for the "locations" answer.
  // Many imported rows have no suburb, so this only names towns we really know.
  const townCounts = new Map();
  for (const store of stores) {
    const town = (store.suburb || '').trim();
    if (!town) continue;
    townCounts.set(town, (townCounts.get(town) || 0) + 1);
  }
  const towns = [...townCounts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([name, count]) => ({ name, count }));

  const pageUrl = `${config.SITE_ORIGIN}/vinnies-melbourne`;

  // Every answer below is built from the rows on this page: no counts, hours,
  // addresses or phone numbers are invented.
  const faq = [];
  if (stores.length) {
    faq.push({
      question: 'How do I find a Vinnies op shop near me?',
      answer: 'This page groups every Vinnies op shop in our Victorian directory by distance from ' +
        'Melbourne\'s CBD and Geelong, then by town for the rest of the state, and each card links ' +
        'to a place page with its map pin, source and credit. Open the Near me page and share your ' +
        'location, or type your suburb or postcode, to sort the whole directory by distance from ' +
        'you. Details can change, so please check with the store before you go.',
    });

    const townNames = towns.map((town) => town.name);
    const townList = townNames.length > 8
      ? `${townNames.slice(0, 8).join(', ')} and more`
      : townNames.join(', ');
    faq.push({
      question: 'Where are St Vinnies locations in Victoria?',
      answer: (townList
        ? `The St Vinnies op shop locations in our Victorian directory include ${townList}. `
        : '') +
        `They are grouped on this page by distance from Melbourne's CBD and from Geelong, ` +
        'then by town for the rest of the state, and each card links to its own page with a ' +
        'map pin, source and credit. Open the Near me page and share your location, or type ' +
        'your suburb or postcode, to sort every Vinnies listing by distance from you.',
    });

    const counts = [
      `${melbourne.length} within about ${VINNIES_AREAS[0].radiusKm} km of Melbourne's CBD`,
      geelong.length
        ? `${geelong.length} within about ${VINNIES_AREAS[1].radiusKm} km of Geelong`
        : 'none near Geelong yet',
      elsewhere.length ? `${elsewhere.length} outside those two distance groups` : 'none outside those two areas yet',
    ];
    const nearestText = nearestByArea.map((area) =>
      ` The nearest to ${area.label} in our list is ${area.store.name}` +
      `${area.address ? ` at ${area.address}` : ''}, about ${area.store.distance_text} away.`
    ).join('');
    faq.push({
      question: 'How many Vinnies shops are in Victoria?',
      answer: `Our directory lists ${stores.length} Vinnies op shops in Victoria: ${counts.join(', ')}.${nearestText}` +
        ' For the closest shop to your own location, share it on the Near me page and the whole ' +
        'directory is sorted by distance from you. Some listings have no street address in the ' +
        'open data, but each one has its own page.',
    });

    faq.push({
      question: 'Is Vinnies open now?',
      answer: `Opening hours are shown for ${withHours} of the ${stores.length} listings on ` +
        `this page and phone numbers for ${withPhone}, straight from the open data. Hours can ` +
        'change and this page cannot check live opening times, so please check with the store ' +
        'before you go.',
    });

    faq.push({
      question: 'Can I shop at Vinnies online in Victoria?',
      answer: 'This page is for Vinnies op shops you can visit in person. Each card links to a ' +
        'place page, which shows a website or phone number when the listing has one. ' +
        'KindnessNearMe is a directory only - it does not sell goods or take orders - so for ' +
        'online shopping, donations or opening hours, use the store\'s own website or contact ' +
        'it directly.',
    });

    if (essendonNorth.length) {
      const nearest = essendonNorth[0];
      const nearestAddress = listingAddress(nearest);
      faq.push({
        question: 'Is there a Vinnies op shop near Essendon North?',
        answer: `Our directory lists ${essendonNorth.length} Vinnies op shops within about ` +
          `${ESSENDON_NORTH.radiusKm} km of Essendon North's centre. The closest is ${nearest.name}` +
          `${nearestAddress ? ` at ${nearestAddress}` : ''}, about ${nearest.distance_text} away ` +
          'in a straight line. Distances are measured from the suburb centre, not your exact ' +
          'address, and hours can change, so please check with the store before you go.',
      });
    }
  }

  res.render('vinnies-melbourne', {
    meta: {
      title: `St Vinnies Locations: Vinnies Op Shop Near Me - ${config.SITE_NAME}`,
      description: essendonNorth.length
        ? 'Looking for St Vinnies locations? See Vinnies op shops near Essendon North, Melbourne, ' +
          'Geelong and across Victoria, with addresses, opening hours and a map.'
        : 'Looking for St Vinnies locations? Find a Vinnies op shop near me in Melbourne, Geelong ' +
          'and across Victoria, with addresses, opening hours and a map of shops.',
      robots: stores.length ? 'index,follow' : 'noindex,follow',
      og: null,
    },
    structuredData: [
      sd.breadcrumb([
        { name: 'Home', url: `${config.SITE_ORIGIN}/` },
        { name: 'I want to help', url: `${config.SITE_ORIGIN}/help` },
        { name: 'St Vinnies locations in Victoria', url: pageUrl },
      ]),
      sd.webPage({
        name: 'St Vinnies locations: Vinnies op shops across Victoria',
        description: 'St Vinnies op shop locations in Victoria with addresses, opening hours, phone numbers and a map.',
        url: pageUrl,
        origin: config.SITE_ORIGIN,
      }),
      sd.itemList({
        name: 'Vinnies op shop locations in Victoria',
        origin: config.SITE_ORIGIN,
        items: stores,
      }),
      ...(faq.length ? [sd.faqPage(faq)] : []),
    ],
    center: config.DEFAULT_CENTER,
    areas,
    melbourne,
    geelong,
    elsewhere,
    stores,
    towns,
    nearestByArea,
    essendonNorth,
    essendonNorthCenter: ESSENDON_NORTH.center,
    essendonNorthRadiusKm: ESSENDON_NORTH.radiusKm,
    faq,
    typeLabel,
    useMap: true,
  });
});

/* ------------------------------ Place page --------------------------- */
router.get('/place/:slug', (req, res, next) => {
  const db = req.app.locals.db;
  const listing = dbApi.getPublishedBySlug(db, req.params.slug);
  if (!listing) return next();

  const lat = parseCoord(req.query.lat, 90);
  const lng = parseCoord(req.query.lng, 180);
  let distance = null;
  if (lat !== null && lng !== null && Number.isFinite(listing.lat) && Number.isFinite(listing.lng)) {
    const [withDistance] = sortByDistance([listing], lat, lng);
    distance = withDistance.distance_text;
  }

  const enriched = dbApi.isEnriched(listing);
  const placeUrl = `${config.SITE_ORIGIN}/place/${listing.slug}`;
  const placeDescription = placeMetaDescription(listing, typeLabel(listing.type));
  const nearby = dbApi.listNearby(db, listing, 6);

  // A generated side/header card, only when the worker has rendered one and the
  // place does not already have its own real photo.
  const pieCard = listing.photo_url
    ? null
    : pieCards.getCard(req.path, `${listing.name} - illustrated header image`);

  // Keep title under 65 chars: name + " - " + SITE_NAME
  const maxTitleLength = 65;
  const sitePart = ` - ${config.SITE_NAME}`;
  let nameDisplay = listing.name;
  if (listing.name.length + sitePart.length > maxTitleLength) {
    const available = maxTitleLength - sitePart.length - 1; // -1 for "…"
    nameDisplay = listing.name.slice(0, available).trimEnd().replace(/\s+\S*$/, '') + '…';
  }
  res.render('place', {
    meta: {
      title: `${nameDisplay}${sitePart}`,
      description: placeDescription,
      robots: enriched ? 'index,follow' : 'noindex,follow',
      og: {
        title: listing.name,
        description: placeDescription,
        image: listing.photo_url || (pieCard ? pieCard.og : undefined),
        imageAlt: `${listing.name} - ${config.SITE_NAME}`,
        ...(pieCard ? { imageWidth: 1200, imageHeight: 630, twitterImage: pieCard.og } : {}),
        type: 'place',
      },
    },
    structuredData: [
      sd.breadcrumb([
        { name: 'Home', url: `${config.SITE_ORIGIN}/` },
        { name: 'Near me', url: `${config.SITE_ORIGIN}/near` },
        { name: listing.name, url: placeUrl },
      ]),
      sd.webPage({
        name: `${listing.name} - ${config.SITE_NAME}`,
        description: placeDescription,
        url: placeUrl,
        origin: config.SITE_ORIGIN,
        mainEntity: { '@type': 'Place', name: listing.name, url: placeUrl },
      }),
      sd.place(listing, { origin: config.SITE_ORIGIN }),
    ],
    listing,
    nearby,
    pieCard,
    typeLabel: typeLabel(listing.type),
    typeLabelFn: typeLabel,
    distance,
    enriched,
    shareUrl: placeUrl,
    hasMap: Number.isFinite(listing.lat) && Number.isFinite(listing.lng),
    reportReasons: REPORT_REASONS,
    reportStatus: typeof req.query.report === 'string' ? req.query.report : '',
    useMap: true,
    useShare: true,
    useReport: true,
  });
});

/* -------------------------- Add a place or group --------------------- */
router.get('/add', (req, res) => {
  res.render('add', {
    meta: {
      title: `Add a place or group - ${config.SITE_NAME}`,
      description: 'Add a nearby place or group where kindness already happens. No account needed.',
      robots: 'index,follow',
      og: null,
    },
    structuredData: [
      sd.breadcrumbsForPath('/add', config.SITE_ORIGIN),
      sd.webPage({ name: 'Add a place or group', url: `${config.SITE_ORIGIN}/add`, origin: config.SITE_ORIGIN }),
    ],
    types: TYPES,
    values: {},
    errors: [],
    submitted: false,
  });
});

router.post('/add', (req, res) => {
  const db = req.app.locals.db;
  const limiter = req.app.locals.limiters.addPlace;
  const ip = req.ip || req.socket.remoteAddress || 'unknown';

  const renderForm = (values, errors, status = 400) => {
    res.status(status).render('add', {
      meta: {
        title: `Add a place or group - ${config.SITE_NAME}`,
        description: 'Add a nearby place or group where kindness already happens. No account needed.',
        robots: 'index,follow',
        og: null,
      },
      types: TYPES,
      values,
      errors,
      submitted: false,
    });
  };

  // Honeypot: real people never fill this hidden field in.
  if (String(req.body.website_confirm || '').trim() !== '') {
    return renderForm(req.body, ['This submission looked like spam and was not saved.']);
  }

  const rate = limiter.check(ip);
  if (!rate.allowed) {
    return renderForm(req.body, [
      'You have sent a few submissions already. Please try again later, or email us instead.',
    ], 429);
  }

  const { ok, errors, data } = validateAddPlaceForm(req.body);
  if (!ok) return renderForm(req.body, errors);

  const takenSlug = db.prepare('SELECT 1 FROM listings WHERE slug = ?');
  const slug = uniqueSlug(data.name, (candidate) => Boolean(takenSlug.get(candidate)));

  const contactEmail = data.contact_email;
  delete data.contact_email;

  dbApi.insertListing(db, { ...data, slug });

  console.log(`[add] pending submission saved: ${data.name} (follow-up: ${contactEmail || 'none provided'})`);

  return res.status(201).render('add', {
    meta: {
      title: `Thanks - ${config.SITE_NAME}`,
      description: 'Thank you for adding a place.',
      robots: 'noindex,follow',
      og: null,
    },
    types: TYPES,
    values: {},
    errors: [],
    submitted: true,
    submittedName: data.name,
  });
});

/* --------------------------- Global impact --------------------------- */
router.get('/impact', (req, res) => {
  const db = req.app.locals.db;
  const idea = ideaForDate();
  res.render('impact', {
    meta: {
      title: `Global impact - ${config.SITE_NAME}`,
      description: "Tap when you have done something kind. Anonymous, no account needed. See the shared global kindness counter and today's small kindness idea.",
      robots: 'index,follow',
      og: null,
    },
    structuredData: [
      sd.breadcrumbsForPath('/impact', config.SITE_ORIGIN),
      sd.article({
        headline: "Today's one small kindness",
        description: idea.text,
        datePublished: idea.date,
        url: `${config.SITE_ORIGIN}/impact`,
        origin: config.SITE_ORIGIN,
      }),
    ],
    total: dbApi.getKindnessTotal(db),
    note: config.KINDNESS_COUNTER_NOTE,
    idea,
    useCounter: true,
  });
});

/* ------------------------------ About etc ---------------------------- */
router.get('/about', (req, res) => {
  res.render('about', {
    meta: {
      title: `About KindnessNearMe: kind people & places near you`,
      description:
        'About KindnessNearMe: a free directory where kind people find places, groups and situations ' +
        'near them - including food banks, community meals, op shops, neighbourhood houses and ' +
        'volunteer groups. Discover kind situations and add your own today.',
      robots: 'index,follow',
      og: null,
    },
    structuredData: [
      sd.breadcrumbsForPath('/about', config.SITE_ORIGIN),
      sd.faqPage([
        {
          question: 'What is KindnessNearMe?',
          answer:
            'KindnessNearMe is a free, mobile-first directory and map. It helps people find real ' +
            'places and groups nearby where kindness already happens, and it encourages small ' +
            'everyday acts. It is a directory and a map, not a social network that matches strangers.',
        },
        {
          question: 'Is KindnessNearMe a charity?',
          answer: config.CHARITY_LINE + ' It does not take donations. There is a small support ' +
            'link in the footer to help cover hosting, which is a tip for upkeep, not a charity donation.',
        },
        {
          question: 'Is it free to use?',
          answer: 'Yes. KindnessNearMe is free to use. There is no account system and no payment.',
        },
        {
          question: 'Where does the data come from?',
          answer:
            'Listings come from open data (for example OpenStreetMap and official registers) and ' +
            'from people who add places through the site. Each listing shows its source, licence ' +
            'and credit line on its own page. We do not invent listings, opening hours, phone ' +
            'numbers, websites or photos.',
        },
        {
          question: 'How do I add a place?',
          answer:
            'Use the Add a place or group form. No account is needed. Please add real places only, ' +
            'and please do not add anything you have not checked. Every new submission is saved as ' +
            'pending and checked by a moderator before it appears publicly.',
        },
        {
          question: 'What are kind people near me?',
          answer:
            'Kind people are volunteers, community organizers and everyday folks who run the food banks, op shops, community meals and neighbourhood houses listed in our directory. Each listing shows real people behind the kind work, so you can find and support them in your area.',
        },
        {
          question: 'What is a kind situation near me?',
          answer:
            'A kind situation is a real place or event where kindness happens - such as a community meal, a free op shop, a food bank distribution, or a neighbourhood gathering. These are non-social-network opportunities to give or receive help locally.',
        },
        {
          question: 'What is kindhearted search near me?',
          answer:
            'A kindhearted search looks for places and groups where kindness is already happening. KindnessNearMe directories real listings - food banks, community meals, op shops and more - so you can find help or ways to give help without guessing.',
        },
        {
          question: 'What is kindhearted today near me?',
          answer:
            'Kindhearted today refers to small, everyday acts of kindness you can do right now - such as donating to a local food bank, volunteering at a community meal, or simply sharing information about a nearby op shop where others can find help.',
        },
      ]),
    ],
  });
});

/* ------------------------------- FAQ -------------------------------- */
router.get('/faq', (req, res) => {
  res.render('faq', {
    meta: {
      title: `FAQ - ${config.SITE_NAME}`,
      description:
        'Answers about finding places near you, adding a listing, corrections, reports, ' +
        'privacy and what KindnessNearMe cannot list.',
      robots: 'index,follow',
      og: null,
    },
    structuredData: [
      sd.breadcrumbsForPath('/faq', config.SITE_ORIGIN),
      sd.faqPage(FAQ_PAGE_FAQ.map((item) => ({
        question: item.question,
        answer: plainText(item.answer),
      }))),
    ],
    faq: FAQ_PAGE_FAQ,
  });
});

router.get('/terms', (req, res) => {
  res.render('terms', {
    meta: {
      title: `Terms of use - ${config.SITE_NAME}`,
      description: 'Terms of use, the use-at-your-own-risk disclaimer, and our anti-scraping rule.',
      robots: 'index,follow',
      og: null,
    },
    structuredData: [
      sd.breadcrumbsForPath('/terms', config.SITE_ORIGIN),
      sd.webPage({ name: 'Terms of use', url: `${config.SITE_ORIGIN}/terms`, origin: config.SITE_ORIGIN }),
    ],
  });
});

router.get('/privacy', (req, res) => {
  res.render('privacy', {
    meta: {
      title: `Privacy - ${config.SITE_NAME}`,
      description: 'How KindnessNearMe handles location, the kindness counter, cookies, advertising and form submissions.',
      robots: 'index,follow',
      og: null,
    },
    structuredData: [
      sd.breadcrumbsForPath('/privacy', config.SITE_ORIGIN),
      sd.webPage({ name: 'Privacy', url: `${config.SITE_ORIGIN}/privacy`, origin: config.SITE_ORIGIN }),
    ],
  });
});

router.get('/contact', (req, res) => {
  res.render('contact', {
    meta: {
      title: `Contact - ${config.SITE_NAME}`,
      description: 'How to contact KindnessNearMe about a listing, a correction, or something unsafe.',
      robots: 'index,follow',
      og: null,
    },
    structuredData: [
      sd.breadcrumbsForPath('/contact', config.SITE_ORIGIN),
      sd.webPage({ name: 'Contact', url: `${config.SITE_ORIGIN}/contact`, origin: config.SITE_ORIGIN }),
    ],
  });
});

module.exports = router;

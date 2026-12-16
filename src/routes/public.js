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

router.get('/', (req, res) => {
  const db = req.app.locals.db;
  const preview = defaultPreview(db);
  res.render('home', {
    meta: {
      title: `${config.SITE_NAME} - find places and groups where kindness happens near you`,
      description:
        'A free community directory of nearby food banks, community meals, op shops, ' +
        'neighbourhood houses and volunteer groups. KindnessNearMe is a free community ' +
        'directory, not a registered charity.',
      robots: 'index,follow',
      og: null,
    },
    structuredData: [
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

/* --------------------------- I want to help -------------------------- */
router.get('/help', (req, res) => {
  const db = req.app.locals.db;
  const type = TYPES.some((t) => t.value === req.query.type) ? req.query.type : '';
  const rows = dbApi.listPublished(db, { type: type || undefined, country: 'AU' });

  res.render('help', {
    meta: {
      title: type ? `${typeLabel(type)} near you - ${config.SITE_NAME}` : `I want to help - ${config.SITE_NAME}`,
      description:
        'Browse food banks, community meals, op shops, community centres, neighbourhood ' +
        'houses, seniors programs and volunteer groups.',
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

  // A generated side/header card, only when the worker has rendered one and the
  // place does not already have its own real photo.
  const pieCard = listing.photo_url
    ? null
    : pieCards.getCard(req.path, `${listing.name} - illustrated header image`);

  res.render('place', {
    meta: {
      title: `${listing.name} - ${config.SITE_NAME}`,
      description: listing.description
        ? listing.description.slice(0, 155)
        : `${listing.name}, ${typeLabel(listing.type)}${listing.suburb ? ` in ${listing.suburb}` : ''}.`,
      robots: enriched ? 'index,follow' : 'noindex,follow',
      og: {
        title: listing.name,
        description: listing.description ? listing.description.slice(0, 155) : typeLabel(listing.type),
        image: listing.photo_url || (pieCard ? pieCard.og : `${config.SITE_ORIGIN}/static/icon.svg`),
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
      sd.place(listing, { origin: config.SITE_ORIGIN }),
    ],
    listing,
    pieCard,
    typeLabel: typeLabel(listing.type),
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
      description: 'Tap when you have done something kind. Anonymous, no account needed.',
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
      title: `About - ${config.SITE_NAME}`,
      description: 'What KindnessNearMe is, how data is sourced, and how to add a place.',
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
      ]),
    ],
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
  });
});

module.exports = router;

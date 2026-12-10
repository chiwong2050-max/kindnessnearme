'use strict';

const express = require('express');

const dbApi = require('../db');
const config = require('../config');
const { TYPES, typeLabel } = require('../lib/types');
const { sortByDistance, parseCoord } = require('../lib/geo');
const { searchPublished } = require('../lib/search');
const { todayIdea, ideaForDate } = require('../data/kindnessIdeas');
const { validateAddPlaceForm } = require('../lib/validate');
const { uniqueSlug } = require('../lib/slug');

const router = express.Router();

function metresAway(rows, lat, lng) {
  return sortByDistance(rows, lat, lng);
}

/** Places near the default Melbourne view, used before anyone shares a location. */
function defaultPreview(db, limit = 6) {
  const rows = dbApi.listPublished(db, { country: 'AU' }).filter(
    (row) => Number.isFinite(row.lat) && Number.isFinite(row.lng)
  );
  return metresAway(rows, config.DEFAULT_CENTER.lat, config.DEFAULT_CENTER.lng).slice(0, limit);
}

/* ------------------------------- Home ------------------------------- */
router.get('/', (req, res) => {
  const db = req.app.locals.db;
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
    idea: todayIdea(),
    preview: defaultPreview(db),
    types: TYPES,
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
        image: listing.photo_url || `${config.SITE_ORIGIN}/static/icon.svg`,
        type: 'place',
      },
    },
    listing,
    typeLabel: typeLabel(listing.type),
    distance,
    enriched,
    shareUrl: `${config.SITE_ORIGIN}/place/${listing.slug}`,
    hasMap: Number.isFinite(listing.lat) && Number.isFinite(listing.lng),
    useMap: true,
    useShare: true,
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
  res.render('impact', {
    meta: {
      title: `Global impact - ${config.SITE_NAME}`,
      description: 'Tap when you have done something kind. Anonymous, no account needed.',
      robots: 'index,follow',
      og: null,
    },
    total: dbApi.getKindnessTotal(db),
    note: config.KINDNESS_COUNTER_NOTE,
    idea: ideaForDate(),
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
      description: 'How KindnessNearMe handles location, the kindness counter and form submissions.',
      robots: 'index,follow',
      og: null,
    },
  });
});

module.exports = router;

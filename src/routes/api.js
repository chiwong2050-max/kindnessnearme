'use strict';

const express = require('express');

const dbApi = require('../db');
const config = require('../config');
const { sortByDistance, parseCoord } = require('../lib/geo');
const { searchPublished } = require('../lib/search');
const { hashIp } = require('../lib/session');
const { melbourneDate } = require('../data/kindnessIdeas');
const { TYPES } = require('../lib/types');

const router = express.Router();

const KINDNESS_TAPS_PER_DAY = Number(process.env.KINDNESS_TAPS_PER_DAY || 20);

function publicShape(listing) {
  return {
    id: listing.id,
    slug: listing.slug,
    name: listing.name,
    type: listing.type,
    description: listing.description || null,
    address: listing.address || null,
    suburb: listing.suburb || null,
    state: listing.state || null,
    postcode: listing.postcode || null,
    country: listing.country,
    lat: listing.lat,
    lng: listing.lng,
    opening_hours: listing.opening_hours || null,
    phone: listing.phone || null,
    website: listing.website || null,
    photo_url: listing.photo_url || null,
    credit: listing.credit || null,
    distance_text: listing.distance_text || null,
    distance_km: listing.distance_km === undefined ? null : listing.distance_km,
  };
}

/** JSON feed used by Near me and the map. */
router.get('/api/places', (req, res) => {
  const db = req.app.locals.db;
  const lat = parseCoord(req.query.lat, 90);
  const lng = parseCoord(req.query.lng, 180);
  const q = (req.query.q || '').trim();
  const type = TYPES.some((t) => t.value === req.query.type) ? req.query.type : '';
  const limit = Math.min(Math.max(Number(req.query.limit) || 100, 1), 300);

  let rows = q
    ? searchPublished(db, { q, type: type || undefined, country: req.query.country, limit })
    : dbApi.listPublished(db, { type: type || undefined, country: req.query.country, limit });

  if (lat !== null && lng !== null) {
    rows = sortByDistance(rows, lat, lng);
  }

  res.json({
    center: lat !== null && lng !== null ? { lat, lng } : config.DEFAULT_CENTER,
    count: rows.length,
    places: rows.map(publicShape),
  });
});

/** Anonymous kindness counter tap. */
router.post('/api/kindness', (req, res) => {
  const db = req.app.locals.db;
  const limiter = req.app.locals.limiters.kindness;
  const ip = req.ip || req.socket.remoteAddress || 'unknown';

  const burst = limiter.check(ip);
  if (!burst.allowed) {
    return res.status(429).json({
      ok: false,
      allowed: false,
      total: dbApi.getKindnessTotal(db),
      message: 'That was a lot of kindness. Please try again a little later.',
    });
  }

  const day = melbourneDate();
  const result = dbApi.recordKindnessTap(db, hashIp(ip), day, KINDNESS_TAPS_PER_DAY);
  if (!result.allowed) {
    return res.status(429).json({
      ok: false,
      allowed: false,
      total: dbApi.getKindnessTotal(db),
      message: 'You have reached today\u2019s limit for this device, but the kindness still counts.',
    });
  }

  const total = dbApi.incrementKindnessTotal(db, 1);
  return res.json({
    ok: true,
    allowed: true,
    total,
    message: 'Thank you. That has been added to the shared kindness counter.',
  });
});

router.get('/api/kindness', (req, res) => {
  res.json({ total: dbApi.getKindnessTotal(req.app.locals.db) });
});

module.exports = router;

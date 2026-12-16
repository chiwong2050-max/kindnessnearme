'use strict';

const express = require('express');

const dbApi = require('../db');
const config = require('../config');
const { sortByDistance, parseCoord } = require('../lib/geo');
const { searchPublished } = require('../lib/search');
const { hashIp } = require('../lib/session');
const { utcDate } = require('../data/kindnessIdeas');
const { TYPES, REPORT_REASON_VALUES } = require('../lib/types');

const router = express.Router();

const KINDNESS_TAPS_PER_DAY = Number(process.env.KINDNESS_TAPS_PER_DAY || 20);
const REPORT_NOTE_MAX = 500;

/** True when the caller wants JSON back (the in-page script), false for a plain form post. */
function wantsJsonResponse(req) {
  if (req.is('application/json')) return true;
  return req.accepts(['json', 'html']) === 'json';
}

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

  const day = utcDate();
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

/**
 * One-tap "Report an issue / Suggest an update" for a listing.
 * No login needed. Rate limited per address, with a honeypot as a spam guard.
 * Answers with JSON for the in-page script, or redirects back for a plain form post.
 */
router.post('/api/report', (req, res) => {
  const db = req.app.locals.db;
  const limiter = req.app.locals.limiters.report;
  const ip = req.ip || req.socket.remoteAddress || 'unknown';
  const body = req.body || {};
  const json = wantsJsonResponse(req);
  const slug = String(body.slug || '').trim();

  const fail = (status, code, message) => {
    if (json) return res.status(status).json({ ok: false, message });
    const target = slug ? `/place/${encodeURIComponent(slug)}?report=${code}` : `/?report=${code}`;
    return res.redirect(303, target);
  };

  // Honeypot: real people never fill this hidden field in.
  if (String(body.website_confirm || '').trim() !== '') {
    return fail(400, 'spam', 'This report looked like spam and was not saved.');
  }

  const rate = limiter.check(ip);
  if (!rate.allowed) {
    return fail(429, 'rate', 'You have sent a few reports already. Please try again later.');
  }

  const listing = slug ? dbApi.getPublishedBySlug(db, slug) : null;
  if (!listing) {
    return fail(404, 'missing', 'We could not find that place, so the report was not saved.');
  }

  const reason = String(body.reason || '').trim();
  if (!REPORT_REASON_VALUES.includes(reason)) {
    return fail(400, 'reason', 'Please choose what is wrong before sending.');
  }

  const note = String(body.note || '').trim().slice(0, REPORT_NOTE_MAX);
  dbApi.insertReport(db, { listing_id: listing.id, slug: listing.slug, reason, note });

  const message = 'Thank you. A person will check this place. Nothing is changed automatically.';
  if (json) return res.json({ ok: true, message });
  return res.redirect(303, `/place/${encodeURIComponent(listing.slug)}?report=ok`);
});

module.exports = router;

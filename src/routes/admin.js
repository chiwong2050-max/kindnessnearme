'use strict';

const express = require('express');
const multer = require('multer');

const dbApi = require('../db');
const { requireAdmin, issueSession, clearSession, checkPassword } = require('../lib/session');
const { parseCsv } = require('../lib/csv');
const { importRecords } = require('../lib/import');
const { TYPES, typeLabel } = require('../lib/types');

const router = express.Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } });

/* ------------------------------- Sign in ------------------------------ */
router.get('/login', (req, res) => {
  if (req.isAdmin) return res.redirect('/admin');
  return res.render('admin/login', {
    meta: { title: 'Admin sign in - KindnessNearMe', description: '', robots: 'noindex,nofollow', og: null },
    error: null,
  });
});

router.post('/login', (req, res) => {
  const limiter = req.app.locals.limiters.adminLogin;
  const ip = req.ip || req.socket.remoteAddress || 'unknown';
  if (!limiter.check(ip).allowed) {
    return res.status(429).render('admin/login', {
      meta: { title: 'Admin sign in - KindnessNearMe', description: '', robots: 'noindex,nofollow', og: null },
      error: 'Too many attempts. Please wait a few minutes and try again.',
    });
  }
  if (!checkPassword(req.body.password)) {
    return res.status(401).render('admin/login', {
      meta: { title: 'Admin sign in - KindnessNearMe', description: '', robots: 'noindex,nofollow', og: null },
      error: 'That password was not correct.',
    });
  }
  issueSession(res);
  return res.redirect('/admin');
});

router.post('/logout', (req, res) => {
  clearSession(res);
  res.redirect('/admin/login');
});

/* ------------------------------ Dashboard ----------------------------- */
router.get('/', requireAdmin, (req, res) => {
  const db = req.app.locals.db;
  const counts = db.prepare(
    "SELECT status, COUNT(*) AS total FROM listings WHERE name NOT LIKE '[SAMPLE]%' GROUP BY status"
  ).all();
  const byStatus = Object.fromEntries(counts.map((row) => [row.status, row.total]));
  res.render('admin/dashboard', {
    meta: { title: 'Admin - KindnessNearMe', description: '', robots: 'noindex,nofollow', og: null },
    pending: dbApi.listPending(db),
    counts: byStatus,
    totalKindness: dbApi.getKindnessTotal(db),
    typeLabel,
    flash: req.query.flash || null,
  });
});

router.post('/listings/:id/approve', requireAdmin, (req, res) => {
  dbApi.setStatus(req.app.locals.db, Number(req.params.id), 'published');
  res.redirect('/admin?flash=Published');
});

router.post('/listings/:id/reject', requireAdmin, (req, res) => {
  dbApi.setStatus(req.app.locals.db, Number(req.params.id), 'rejected');
  res.redirect('/admin?flash=Rejected');
});

/* ------------------------------ Edit a row ---------------------------- */
router.get('/listings/:id', requireAdmin, (req, res, next) => {
  const listing = dbApi.getById(req.app.locals.db, Number(req.params.id));
  if (!listing) return next();
  return res.render('admin/edit', {
    meta: { title: 'Edit listing - KindnessNearMe', description: '', robots: 'noindex,nofollow', og: null },
    listing,
    types: TYPES,
    errors: [],
    saved: Boolean(req.query.saved),
  });
});

router.post('/listings/:id', requireAdmin, (req, res, next) => {
  const db = req.app.locals.db;
  const id = Number(req.params.id);
  const listing = dbApi.getById(db, id);
  if (!listing) return next();

  const fields = [
    'name', 'type', 'description', 'address', 'suburb', 'state', 'postcode',
    'country', 'lat', 'lng', 'opening_hours', 'phone', 'website', 'source',
    'source_url', 'source_id', 'licence', 'credit', 'status', 'last_updated',
    'photo_url', 'photo_credit',
  ];
  const data = {};
  for (const field of fields) {
    if (req.body[field] !== undefined) data[field] = req.body[field];
  }
  data.claimed = req.body.claimed ? 1 : 0;

  dbApi.updateListing(db, id, data);
  return res.redirect(`/admin/listings/${id}?saved=1`);
});

/* -------------------------------- Import ------------------------------ */
router.get('/import', requireAdmin, (req, res) => {
  res.render('admin/import', {
    meta: { title: 'Import listings - KindnessNearMe', description: '', robots: 'noindex,nofollow', og: null },
    report: null,
    error: null,
  });
});

router.post('/import', requireAdmin, upload.single('file'), (req, res) => {
  const render = (report, error) => res.render('admin/import', {
    meta: { title: 'Import listings - KindnessNearMe', description: '', robots: 'noindex,nofollow', og: null },
    report,
    error,
  });

  const dryRun = req.body.dry_run === 'on' || req.body.dry_run === 'true' || req.body.dry_run === '1';
  const pasted = (req.body.text || '').trim();
  const file = req.file;

  let payload = pasted;
  let format = (req.body.format || 'csv').toLowerCase();
  if (file && file.buffer) {
    payload = file.buffer.toString('utf8');
    if (/\.json$/i.test(file.originalname || '')) format = 'json';
    else if (/\.csv$/i.test(file.originalname || '')) format = 'csv';
  }

  if (!payload) return render(null, 'Paste some CSV or JSON, or choose a file to upload.');

  let records;
  try {
    if (format === 'json') {
      const parsed = JSON.parse(payload);
      records = Array.isArray(parsed) ? parsed : (Array.isArray(parsed.listings) ? parsed.listings : []);
    } else {
      records = parseCsv(payload);
    }
  } catch (error) {
    return render(null, `That file could not be read: ${error.message}`);
  }

  if (records.length === 0) return render(null, 'No rows were found in that import.');

  const report = importRecords(req.app.locals.db, records, { dryRun });
  return render(report, null);
});

module.exports = router;

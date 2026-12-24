'use strict';

const path = require('path');
const express = require('express');

const config = require('./config');
const structuredData = require('./lib/structuredData');
const { openDatabase } = require('./db');
const { seedSamples } = require('./lib/seed');
const { cookieMiddleware } = require('./lib/cookies');
const { sessionMiddleware } = require('./lib/session');
const { createRateLimiter } = require('./lib/rateLimit');
const networkFeed = require('./lib/networkFeed');

const publicRoutes = require('./routes/public');
const apiRoutes = require('./routes/api');
const seoRoutes = require('./routes/seo');
const adminRoutes = require('./routes/admin');

function createApp(options = {}) {
  const db = options.db || openDatabase(options.dbPath);

  const shouldSeed = options.seedSamples !== undefined
    ? options.seedSamples
    : process.env.SEED_SAMPLES === 'true' && process.env.NODE_ENV !== 'production';
  if (shouldSeed) seedSamples(db);

  const app = express();
  app.disable('x-powered-by');
  app.set('view engine', 'ejs');
  app.set('views', path.join(__dirname, 'views'));
  if (process.env.TRUST_PROXY === 'true') app.set('trust proxy', true);

  const limiters = {
    addPlace: createRateLimiter({ windowMs: 60 * 60 * 1000, max: 5 }),
    kindness: createRateLimiter({ windowMs: 60 * 60 * 1000, max: 60 }),
    report: createRateLimiter({ windowMs: 60 * 60 * 1000, max: 12 }),
    adminLogin: createRateLimiter({ windowMs: 15 * 60 * 1000, max: 10 }),
  };

  /** The host this site serves as (aliases like kindnessnearme.com redirect here). */
  const selfHost = networkFeed.hostFromOrigin(config.SITE_ORIGIN);

  // Warm the sister-app feed cache at boot so the first page render has it.
  networkFeed.getSisterApps(selfHost).catch(() => {});

  app.locals.db = db;
  app.locals.config = config;
  app.locals.limiters = limiters;

  /* ---- 1. Redirect the .com host to the canonical .org address ---- */
  app.use((req, res, next) => {
    const host = String(req.hostname || '').toLowerCase();
    if (config.REDIRECT_HOSTS.includes(host)) {
      return res.redirect(301, `${config.SITE_ORIGIN}${req.originalUrl}`);
    }
    return next();
  });

  /* ---- 2. Baseline headers and parsers ---- */
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Permissions-Policy', 'geolocation=(self)');
    next();
  });

  app.use(cookieMiddleware);
  app.use(sessionMiddleware);
  app.use(express.urlencoded({ extended: false, limit: '200kb' }));
  app.use(express.json({ limit: '2mb' }));
  app.use('/static', express.static(path.join(__dirname, '..', 'public'), { maxAge: '1h' }));

  /* ---- 3. View locals shared by every page ---- */
  app.use(async (req, res, next) => {
    res.locals.site = {
      name: config.SITE_NAME,
      origin: config.SITE_ORIGIN,
      shareImage: config.DEFAULT_SHARE_IMAGE,
      shareImageAlt: config.DEFAULT_SHARE_IMAGE_ALT,
      charityLine: config.CHARITY_LINE,
      disclaimer: config.DISCLAIMER,
      supportUrl: config.SUPPORT_URL,
    };
    res.locals.currentPath = req.path;
    res.locals.query = req.query;
    res.locals.canonical = `${config.SITE_ORIGIN}${req.path}`;
    res.locals.meta = { title: config.SITE_NAME, description: '', robots: 'index,follow', og: null };
    // Every page gets a BreadcrumbList; routes may replace this with a richer set.
    res.locals.structuredData = [structuredData.breadcrumbsForPath(req.path, config.SITE_ORIGIN)];
    res.locals.flash = null;
    // Sister-app strip: the daily funnel feed, loaded server-side with the
    // previous hardcoded links as a fallback, so the footer always renders.
    try {
      res.locals.sisterApps = await networkFeed.getSisterApps(selfHost);
    } catch {
      res.locals.sisterApps = networkFeed.FALLBACK_APPS;
    }
    next();
  });

  /* ---- 4. Routes ---- */
  app.use('/', seoRoutes);
  app.use('/', publicRoutes);
  app.use('/', apiRoutes);
  app.use('/admin', adminRoutes);

  /* ---- 5. 404 and error handling ---- */
  app.use((req, res) => {
    res.status(404).render('404', { meta: { title: `Page not found - ${config.SITE_NAME}`, description: '', robots: 'noindex,follow', og: null } });
  });

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    const status = err.status || 500;
    if (status >= 500) {
      console.error('[error]', err.message);
    }
    res.status(status).render('error', {
      meta: { title: `Something went wrong - ${config.SITE_NAME}`, description: '', robots: 'noindex,follow', og: null },
      status,
      message: status === 404 ? 'That page could not be found.' : 'Something went wrong on our side.',
    });
  });

  app.locals.close = () => db.close();
  return app;
}

module.exports = { createApp };

'use strict';

const express = require('express');

const dbApi = require('../db');
const config = require('../config');

const router = express.Router();

/** Crawlers we are happy to serve public pages to. */
const ALLOWED_BOTS = [
  'Googlebot', 'Googlebot-Image', 'Bingbot', 'DuckDuckBot', 'Slurp',
  'GPTBot', 'OAI-SearchBot', 'ChatGPT-User',
  'ClaudeBot', 'Claude-Web', 'anthropic-ai',
  'PerplexityBot', 'Applebot', 'Applebot-Extended',
  'Google-Extended', 'CCBot', 'Amazonbot', 'Meta-ExternalAgent',
];

router.get('/robots.txt', (req, res) => {
  const lines = ['# KindnessNearMe robots.txt', 'User-agent: *', 'Disallow: /admin', 'Disallow: /api/', 'Disallow: /add', '', '# Well-known search and AI answer bots may read the public pages.'];
  for (const bot of ALLOWED_BOTS) {
    lines.push(`User-agent: ${bot}`, 'Allow: /', 'Disallow: /admin', 'Disallow: /api/', '');
  }
  lines.push(`Sitemap: ${config.SITE_ORIGIN}/sitemap.xml`);
  res.type('text/plain').send(`${lines.join('\n')}\n`);
});

/** Sitemap index: one entry per country that has enriched, published pages. */
router.get('/sitemap.xml', (req, res) => {
  const db = req.app.locals.db;
  const countries = dbApi.distinctCountries(db).filter((code) => countryHasEnriched(db, code));
  const entries = countries.length > 0 ? countries : ['au'];
  const body = entries.map((code) =>
    `  <sitemap><loc>${config.SITE_ORIGIN}/sitemap-${code}.xml</loc></sitemap>`).join('\n');
  res.type('application/xml').send(
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
    `  <sitemap><loc>${config.SITE_ORIGIN}/sitemap-pages.xml</loc></sitemap>\n${body}\n` +
    `</sitemapindex>\n`
  );
});

/** Static, always-safe pages. */
router.get('/sitemap-pages.xml', (req, res) => {
  const pages = ['/', '/help', '/near', '/impact', '/add', '/about', '/terms', '/privacy'];
  res.type('application/xml').send(urlset(pages.map((path) => ({
    loc: `${config.SITE_ORIGIN}${path}`,
    changefreq: 'weekly',
    priority: path === '/' ? '1.0' : '0.6',
  }))));
});

/** Per-country sitemap: only enriched, published pages. */
router.get('/sitemap-:country([a-z]{2}).xml', (req, res) => {
  const db = req.app.locals.db;
  const country = req.params.country.toUpperCase();
  const rows = dbApi.listPublished(db, { country })
    .filter((listing) => dbApi.isEnriched(listing) && listing.slug);
  res.type('application/xml').send(urlset(rows.map((listing) => ({
    loc: `${config.SITE_ORIGIN}/place/${listing.slug}`,
    lastmod: listing.last_updated || undefined,
    changefreq: 'monthly',
    priority: '0.7',
  }))));
});

function countryHasEnriched(db, code) {
  return dbApi.listPublished(db, { country: code.toUpperCase() })
    .some((listing) => dbApi.isEnriched(listing));
}

function urlset(items) {
  const urls = items.map((item) => {
    const parts = [`    <loc>${escapeXml(item.loc)}</loc>`];
    if (item.lastmod) parts.push(`    <lastmod>${escapeXml(item.lastmod)}</lastmod>`);
    if (item.changefreq) parts.push(`    <changefreq>${item.changefreq}</changefreq>`);
    if (item.priority) parts.push(`    <priority>${item.priority}</priority>`);
    return `  <url>\n${parts.join('\n')}\n  </url>`;
  }).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
}

function escapeXml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

module.exports = router;

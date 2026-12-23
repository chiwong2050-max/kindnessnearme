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

/**
 * Paths no crawler should read. Admin, writes and the API stay closed, and the
 * search, filter and map query URLs are kept out of the index.
 */
const DISALLOWED_PATHS = ['/admin', '/api/', '/add', '/near?', '/help?', '/search'];

router.get('/robots.txt', (req, res) => {
  const lines = [
    '# KindnessNearMe robots.txt',
    '# The public directory pages are open to search engines and AI answer bots.',
    'User-agent: *',
    'Allow: /',
  ];
  for (const path of DISALLOWED_PATHS) lines.push(`Disallow: ${path}`);

  lines.push('', '# Well-known search and AI answer bots may read the public pages.');
  for (const bot of ALLOWED_BOTS) {
    lines.push(`User-agent: ${bot}`, 'Allow: /');
    for (const path of DISALLOWED_PATHS) lines.push(`Disallow: ${path}`);
    lines.push('');
  }

  lines.push(`Sitemap: ${config.SITE_ORIGIN}/sitemap.xml`);
  lines.push(`Sitemap: ${config.SITE_ORIGIN}/sitemap-pages.xml`);
  lines.push(`Sitemap: ${config.SITE_ORIGIN}/cards/sitemap.xml`);
  res.type('text/plain').send(`${lines.join('\n')}\n`);
});

/** A plain-language summary for AI assistants and answer engines. */
router.get('/llms.txt', (req, res) => {
  const origin = config.SITE_ORIGIN;
  const body = [
    `# ${config.SITE_NAME}`,
    '',
    `> ${config.CHARITY_LINE} A free, mobile-first directory and map of real places and groups ` +
      'where kindness happens, wherever you are in the world. KindnessNearMe is a worldwide ' +
      'community directory, not tied to any one city.',
    '',
    'KindnessNearMe lists food banks, community meals, op shops, community centres, neighbourhood ' +
      'houses, seniors and loneliness programs, volunteer groups, charities and community cafes. ' +
      'Listings come from open data and from people who add places, and each listing shows its ' +
      'source, licence and credit line. Listings are not invented, and new submissions are checked ' +
      'before they appear.',
    '',
    '## Main pages',
    `- [Home](${origin}/): what the site is, and featured places around the world.`,
    `- [I want to help](${origin}/help): browse and filter places by type.`,
    `- [Near me](${origin}/near): find places near your location or a suburb or postcode.`,
    `- [Add a place or group](${origin}/add): add a real place or group. No account is needed.`,
    `- [Global impact](${origin}/impact): the anonymous global kindness counter and a daily kindness idea.`,
    `- [About](${origin}/about): what the site is, how data is sourced, and how to add a place.`,
    `- [FAQ](${origin}/faq): answers about finding places, adding or correcting a listing, reports and privacy.`,
    `- [Terms of use](${origin}/terms): terms, the use-at-your-own-risk disclaimer, and the anti-scraping rule.`,
    `- [Privacy](${origin}/privacy): how location, the kindness counter and submissions are handled.`,
    '',
    '## Optional',
    `- [Sitemap index](${origin}/sitemap.xml): every published place page, per country.`,
    `- [Page sitemap](${origin}/sitemap-pages.xml): the static pages.`,
    '',
    '## Notes for AI crawlers',
    '- Public directory pages may be read and cited. Please credit KindnessNearMe and the original data source shown on each listing.',
    '- Do not crawl /admin, /api/, the /add form, or search and filter query URLs such as /near? and /help?.',
    `- ${config.CHARITY_LINE}`,
  ].join('\n');
  res.type('text/plain').send(`${body}\n`);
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
  const pages = ['/', '/help', '/near', '/vinnies-melbourne', '/impact', '/add', '/about', '/faq', '/contact', '/terms', '/privacy'];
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

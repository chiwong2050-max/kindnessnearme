'use strict';

/**
 * Small builders for the JSON-LD blocks rendered in <head>.
 * Each function returns a plain object; the layout serialises them.
 */
const config = require('../config');

/** Human names for the top-level pages, used to build breadcrumbs. */
const SECTION_NAMES = {
  '/help': 'I want to help',
  '/near': 'Near me',
  '/add': 'Add a place',
  '/impact': 'Global impact',
  '/about': 'About',
  '/faq': 'FAQ',
  '/contact': 'Contact',
  '/terms': 'Terms of use',
  '/privacy': 'Privacy',
};

/** Types that are genuinely a business as well as a place. */
const BUSINESS_TYPES = new Set(['op_shop', 'community_cafe', 'charity']);

function breadcrumb(items) {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: items.map((item, index) => ({
      '@type': 'ListItem',
      position: index + 1,
      name: item.name,
      item: item.url,
    })),
  };
}

/** A breadcrumb that is valid on every page, even ones with no deeper structure. */
function breadcrumbsForPath(path, origin) {
  const items = [{ name: 'Home', url: `${origin}/` }];
  const sectionName = SECTION_NAMES[path];
  if (sectionName) items.push({ name: sectionName, url: `${origin}${path}` });
  return breadcrumb(items);
}

function itemList({ name, origin, items }) {
  const list = Array.isArray(items) ? items : [];
  return {
    '@context': 'https://schema.org',
    '@type': 'ItemList',
    name,
    numberOfItems: list.length,
    itemListElement: list.map((item, index) => {
      const url = item.url || (item.slug ? `${origin}/place/${item.slug}` : undefined);
      const entry = { '@type': 'ListItem', position: index + 1, name: item.name };
      if (url) entry.url = url;
      return entry;
    }),
  };
}

function place(listing, options = {}) {
  const origin = options.origin || config.SITE_ORIGIN;
  const types = BUSINESS_TYPES.has(listing.type) ? ['Place', 'LocalBusiness'] : ['Place'];

  const node = {
    '@context': 'https://schema.org',
    '@type': types.length === 1 ? types[0] : types,
    name: listing.name,
    url: `${origin}/place/${listing.slug}`,
  };
  if (listing.description) node.description = listing.description;
  if (listing.phone) node.telephone = listing.phone;
  if (listing.website) node.sameAs = listing.website;

  const address = { '@type': 'PostalAddress' };
  if (listing.address) address.streetAddress = listing.address;
  if (listing.suburb) address.addressLocality = listing.suburb;
  if (listing.state) address.addressRegion = listing.state;
  if (listing.postcode) address.postalCode = listing.postcode;
  if (listing.country) address.addressCountry = listing.country;
  if (Object.keys(address).length > 1) node.address = address;

  if (Number.isFinite(listing.lat) && Number.isFinite(listing.lng)) {
    node.geo = { '@type': 'GeoCoordinates', latitude: listing.lat, longitude: listing.lng };
  }
  return node;
}

/**
 * The page itself, so detail pages still declare what kind of page they are
 * alongside the entity they describe (a Place, an Article and so on).
 */
function webPage({ name, description, url, origin, mainEntity }) {
  const site = origin || config.SITE_ORIGIN;
  const node = {
    '@context': 'https://schema.org',
    '@type': 'WebPage',
    name,
    url,
    isPartOf: { '@type': 'WebSite', name: config.SITE_NAME, url: `${site}/` },
  };
  if (description) node.description = description;
  if (mainEntity) node.mainEntity = mainEntity;
  return node;
}

function faqPage(questions) {
  return {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: (questions || []).map((item) => ({
      '@type': 'Question',
      name: item.question,
      acceptedAnswer: { '@type': 'Answer', text: item.answer },
    })),
  };
}

/**
 * The site itself, optionally with the search action the Near me page already
 * supports. `searchUrl` is a template containing {search_term_string}.
 */
function webSite({ origin, searchUrl } = {}) {
  const site = origin || config.SITE_ORIGIN;
  const node = {
    '@context': 'https://schema.org',
    '@type': 'WebSite',
    name: config.SITE_NAME,
    url: `${site}/`,
  };
  if (searchUrl) {
    node.potentialAction = {
      '@type': 'SearchAction',
      target: { '@type': 'EntryPoint', urlTemplate: searchUrl },
      'query-input': 'required name=search_term_string',
    };
  }
  return node;
}

function article({ headline, description, datePublished, url, origin }) {
  const site = origin || config.SITE_ORIGIN;
  return {
    '@context': 'https://schema.org',
    '@type': 'Article',
    headline,
    description,
    datePublished,
    mainEntityOfPage: url,
    author: { '@type': 'Organization', name: config.SITE_NAME, url: site },
    publisher: { '@type': 'Organization', name: config.SITE_NAME, url: site },
  };
}

module.exports = {
  SECTION_NAMES,
  BUSINESS_TYPES,
  breadcrumb,
  breadcrumbsForPath,
  itemList,
  place,
  webPage,
  faqPage,
  webSite,
  article,
};

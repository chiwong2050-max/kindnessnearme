'use strict';

const { isKnownType, TYPE_VALUES } = require('./types');

const MAX_LENGTHS = {
  name: 160,
  type: 40,
  description: 1200,
  address: 240,
  suburb: 120,
  state: 60,
  postcode: 16,
  country: 4,
  opening_hours: 240,
  phone: 40,
  website: 300,
  contact_email: 160,
};

/**
 * Terms we never want in a listing shown as a kindness opportunity.
 * Includes adult/dating/gambling content and clinical or unsafe services.
 */
const BLOCKED_TERMS = [
  'escort', 'sex work', 'brothel', 'onlyfans', 'hookup', 'dating site',
  'casino', 'betting', 'poker', 'gambling', 'viagra', 'cbd gummies',
  'crypto giveaway', 'loan offer', 'payday loan', 'porn', 'nsfw',
  'needle exchange', 'safe injecting', 'supervised injecting', 'methadone',
  'nude', 'weapons', 'gun sale', 'ammunition',
];

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function trim(value) {
  if (value === undefined || value === null) return '';
  return String(value).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim();
}

function stripTags(value) {
  return trim(value).replace(/<[^>]*>/g, ' ');
}

function clamp(value, max) {
  const text = trim(value);
  return text.length > max ? text.slice(0, max) : text;
}

function normalizeWebsite(value) {
  const raw = trim(value);
  if (!raw) return '';
  if (/^https?:\/\//i.test(raw)) return raw;
  if (/^[a-z0-9.-]+\.[a-z]{2,}(\/.*)?$/i.test(raw)) return `https://${raw}`;
  return '';
}

function containsBlockedTerms(...values) {
  const haystack = values.filter(Boolean).join(' ').toLowerCase();
  return BLOCKED_TERMS.some((term) => haystack.includes(term));
}

/**
 * Validate and clean the public "Add a place or group" form.
 * Returns { ok, errors, data } where data is safe to store.
 */
function validateAddPlaceForm(body) {
  const errors = [];
  const name = stripTags(clamp(body.name, MAX_LENGTHS.name));
  const typeRaw = trim(body.type);
  const type = isKnownType(typeRaw) ? typeRaw : '';
  const address = stripTags(clamp(body.address, MAX_LENGTHS.address));
  const suburb = stripTags(clamp(body.suburb, MAX_LENGTHS.suburb));
  const state = stripTags(clamp(body.state, MAX_LENGTHS.state));
  const postcode = stripTags(clamp(body.postcode, MAX_LENGTHS.postcode));
  const country = (stripTags(clamp(body.country, MAX_LENGTHS.country)) || 'AU').toUpperCase();
  const openingHours = stripTags(clamp(body.opening_hours, MAX_LENGTHS.opening_hours));
  const phone = stripTags(clamp(body.phone, MAX_LENGTHS.phone));
  const website = normalizeWebsite(body.website);
  const description = stripTags(clamp(body.description, MAX_LENGTHS.description));
  const contactEmail = trim(body.contact_email);

  if (name.length < 2) errors.push('Please add the name of the place or group.');
  if (!type) errors.push('Please choose a type from the list.');
  if (!address && !suburb) errors.push('Please add an address or at least a suburb.');
  if (country.length > 4) errors.push('Please use a two-letter country code, for example AU.');
  if (body.website && !website) errors.push('That website address does not look right.');
  if (contactEmail && !EMAIL_RE.test(contactEmail)) errors.push('That contact email does not look right.');
  if (containsBlockedTerms(name, description, address, openingHours, suburb)) {
    errors.push('This submission contains content that is not allowed on KindnessNearMe.');
  }

  const data = {
    name,
    type: type || 'other',
    address,
    suburb,
    state,
    postcode,
    country,
    opening_hours: openingHours,
    phone,
    website,
    description,
    source: 'user submission',
    status: 'pending',
    claimed: 0,
    last_updated: new Date().toISOString().slice(0, 10),
    contact_email: contactEmail,
  };

  return { ok: errors.length === 0, errors, data };
}

module.exports = {
  MAX_LENGTHS,
  BLOCKED_TERMS,
  trim,
  stripTags,
  clamp,
  normalizeWebsite,
  containsBlockedTerms,
  validateAddPlaceForm,
  TYPE_VALUES,
};

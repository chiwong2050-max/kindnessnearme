'use strict';

/** Make a URL-friendly slug from a name. */
function slugify(input) {
  return String(input || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
}

/**
 * Slug that is unique within the listings table.
 * `isTaken` receives a candidate slug and returns true when it is already used.
 */
function uniqueSlug(name, isTaken, fallbackId) {
  const base = slugify(name) || `place-${fallbackId || Date.now()}`;
  let candidate = base;
  let counter = 2;
  while (isTaken(candidate)) {
    candidate = `${base}-${counter}`;
    counter += 1;
    if (counter > 500) {
      candidate = `${base}-${Date.now()}`;
      break;
    }
  }
  return candidate;
}

module.exports = { slugify, uniqueSlug };

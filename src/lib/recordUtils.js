'use strict';

const { normalizeRow, insertListing, updateListing } = require('../db');
const { isKnownType } = require('./types');

/** Small helpers shared by the import pipeline. */
function isKnownTypeValue(value) {
  return isKnownType(value);
}

module.exports = { normalizeRow, insertListing, updateListing, isKnownTypeValue };

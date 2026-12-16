'use strict';

/** The place types used across the site (value -> human label). */
const TYPES = [
  { value: 'food_bank', label: 'Food bank' },
  { value: 'food_relief', label: 'Food relief' },
  { value: 'community_meal', label: 'Community meal' },
  { value: 'op_shop', label: 'Op shop' },
  { value: 'community_centre', label: 'Community centre' },
  { value: 'neighbourhood_house', label: 'Neighbourhood house' },
  { value: 'seniors_program', label: "Seniors' and loneliness program" },
  { value: 'volunteer_group', label: 'Volunteer group' },
  { value: 'charity', label: 'Charity' },
  { value: 'community_cafe', label: 'Community cafe' },
  { value: 'other', label: 'Other' },
];

const TYPE_VALUES = TYPES.map((t) => t.value);
const TYPE_LABELS = Object.fromEntries(TYPES.map((t) => [t.value, t.label]));

function typeLabel(value) {
  return TYPE_LABELS[value] || TYPE_LABELS.other;
}

function isKnownType(value) {
  return TYPE_VALUES.includes(value);
}

/** The fixed set of one-tap report reasons offered on every listing. */
const REPORT_REASONS = [
  { value: 'link_broken', label: 'Link broken' },
  { value: 'closed_moved', label: 'Organization closed / moved' },
  { value: 'wrong_details', label: 'Wrong details' },
  { value: 'inappropriate', label: 'Inappropriate content' },
];

const REPORT_REASON_VALUES = REPORT_REASONS.map((r) => r.value);

module.exports = {
  TYPES,
  TYPE_VALUES,
  TYPE_LABELS,
  typeLabel,
  isKnownType,
  REPORT_REASONS,
  REPORT_REASON_VALUES,
};

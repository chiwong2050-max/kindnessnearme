'use strict';

/** Central site configuration, all overridable with environment variables. */
const SITE_ORIGIN = (process.env.SITE_ORIGIN || 'https://kindnessnearme.org').replace(/\/+$/, '');

const REDIRECT_HOSTS = (process.env.REDIRECT_HOSTS || 'kindnessnearme.com,www.kindnessnearme.com')
  .split(',')
  .map((host) => host.trim().toLowerCase())
  .filter(Boolean);

const SITE_NAME = 'KindnessNearMe';

/** Default map view until someone shares a location or searches. */
const DEFAULT_CENTER = { lat: -37.8136, lng: 144.9631, label: 'Melbourne, Australia' };

/** Canonical disclaimer wording, reused in the footer, About and Terms. */
const DISCLAIMER =
  'Information on KindnessNearMe comes from open data and from people who add places. ' +
  'It may be out of date or wrong, so please check with the place before you rely on it. ' +
  'This site is not medical advice or legal advice. Use at your own risk. ' +
  'KindnessNearMe is a free community directory, not a registered charity.';

const CHARITY_LINE = 'KindnessNearMe is a free community directory, not a registered charity.';

const SUPPORT_URL = 'https://buymeacoffee.com/aussieloo?ref=kindnessnearme';

const KINDNESS_COUNTER_NOTE =
  'This number is a shared celebration of small acts of kindness. It is not an official ' +
  'charity statistic, and nobody is identified when they tap it.';

module.exports = {
  SITE_ORIGIN,
  REDIRECT_HOSTS,
  SITE_NAME,
  DEFAULT_CENTER,
  DISCLAIMER,
  CHARITY_LINE,
  SUPPORT_URL,
  KINDNESS_COUNTER_NOTE,
};

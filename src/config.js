'use strict';

/** Central site configuration, all overridable with environment variables. */
const SITE_ORIGIN = (process.env.SITE_ORIGIN || 'https://kindnessnearme.org').replace(/\/+$/, '');

const REDIRECT_HOSTS = (process.env.REDIRECT_HOSTS || 'kindnessnearme.com,www.kindnessnearme.com')
  .split(',')
  .map((host) => host.trim().toLowerCase())
  .filter(Boolean);

const SITE_NAME = 'KindnessNearMe';

/**
 * Default social share image (og:image / twitter:image), used on any public page
 * that does not have a more specific image of its own. Must be an absolute https
 * URL of a real image on this site, so shared links always show a preview picture.
 */
const DEFAULT_SHARE_IMAGE =
  process.env.DEFAULT_SHARE_IMAGE || `${SITE_ORIGIN}/cards/view/20261218_kindness-0107_band.webp`;

/** Alt text for the default share image, so og:image is never described by the title alone. */
const DEFAULT_SHARE_IMAGE_ALT =
  `${SITE_NAME} - find places and groups where kindness happens near you`;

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
  DEFAULT_SHARE_IMAGE,
  DEFAULT_SHARE_IMAGE_ALT,
  DEFAULT_CENTER,
  DISCLAIMER,
  CHARITY_LINE,
  SUPPORT_URL,
  KINDNESS_COUNTER_NOTE,
};

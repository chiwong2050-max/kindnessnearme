'use strict';

/**
 * Sister-app strip feed (https://tezza.dev/network.json).
 *
 * The funnel engine on OVH2 rebuilds the feed every morning, listing the 3-5
 * same-topic sister apps for this site. The list is fetched server-side with a
 * small in-memory cache, so pages render with it directly: no client JS, no
 * third-party request from the browser. If the feed is down we keep serving
 * the last good list, and fall back to the links the footer used to hardcode.
 */

const DEFAULT_FEED_URL = 'https://tezza.dev/network.json';

/** A loaded feed stays fresh for 6 hours; the feed itself is rebuilt daily. */
const CACHE_TTL_MS = 6 * 60 * 60 * 1000;

/** Do not let a slow feed hold up a page render for more than this. */
const FETCH_TIMEOUT_MS = 2500;

/** After a failed fetch, wait this long before trying the feed again. */
const ERROR_COOLDOWN_MS = 5 * 60 * 1000;

/** Never render more than this many sister links. */
const MAX_APPS = 5;

/** Hard safety net: whatever the feed says, these hosts are never linked. */
const BLOCKED_HOSTS = new Set([
  'listenaudio.app',
  'localaus.xyz',
  'ausstay.app',
  'aussiefinder.app',
  'localaus.app',
  'neighborlocal.com',
  'localeventfinder.com',
]);

/** Shown when the feed has never loaded: the links the footer used to hardcode. */
const FALLBACK_APPS = [
  { host: 'localeventfinder.community', name: 'EventBeacon', blurb: 'Find local events: markets, classes, meetups and music.' },
  { host: 'neighborlocal.community', name: 'LocalHive', blurb: 'Meet nearby people, join local groups and small local events.' },
  { host: 'listnear.app', name: 'ListNear', blurb: 'Free local classifieds across the United States.' },
  { host: 'dealpass.app', name: 'DealPass', blurb: 'Free local deals from nearby businesses, shown on your phone.' },
];

/** Something that can plausibly be a hostname (lowercase, dotted, no scheme). */
const HOSTNAME_RE = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/;

/** Module-level cache, shared by every app instance in this process. */
const state = { apps: null, fetchedAt: 0, errorAt: 0, loading: null };

function feedUrl() {
  return (process.env.NETWORK_FEED_URL || DEFAULT_FEED_URL).trim();
}

/** Tests set NETWORK_FEED_URL=off so the suite never touches the network. */
function feedDisabled(url) {
  return /^(off|false|none|disabled)$/i.test(url);
}

/** The host this site serves as, e.g. kindnessnearme.org, from SITE_ORIGIN. */
function hostFromOrigin(origin) {
  try {
    return new URL(origin).hostname.toLowerCase();
  } catch {
    return 'kindnessnearme.org';
  }
}

/** Resolve a host through the feed aliases (.com maps to the .org list). */
function canonicalHost(selfHost, aliases) {
  const mapped = aliases && aliases[selfHost];
  return String(mapped || selfHost || '').trim().toLowerCase();
}

/** Hosts that would point the strip back at this site (self plus its aliases). */
function selfHosts(self, aliases) {
  const blocked = new Set([self, `www.${self}`]);
  for (const [alias, target] of Object.entries(aliases || {})) {
    if (String(target).trim().toLowerCase() === self) {
      const aliasHost = String(alias).trim().toLowerCase();
      blocked.add(aliasHost);
      blocked.add(`www.${aliasHost}`);
    }
  }
  return blocked;
}

/**
 * Pure mapping from a feed document to the rendered app list: resolves this
 * host's alias, drops unusable, blocked and self-pointing entries, caps at 5.
 */
function appsFromFeed(feed, selfHost) {
  if (!feed || typeof feed !== 'object' || !feed.sites || typeof feed.sites !== 'object') return [];
  const aliases = feed.aliases && typeof feed.aliases === 'object' ? feed.aliases : {};
  const self = canonicalHost(selfHost, aliases);
  const blocked = selfHosts(self, aliases);
  const site = feed.sites[self];
  const sisters = site && Array.isArray(site.sisters) ? site.sisters : [];
  const apps = [];
  const seen = new Set();
  for (const sister of sisters) {
    if (apps.length >= MAX_APPS) break;
    if (!sister || typeof sister !== 'object') continue;
    const host = String(sister.d || '').trim().toLowerCase();
    if (!HOSTNAME_RE.test(host)) continue;
    if (host === self || host.endsWith(`.${self}`)) continue;
    if (blocked.has(host) || blocked.has(`www.${host}`)) continue;
    if (BLOCKED_HOSTS.has(host) || BLOCKED_HOSTS.has(`www.${host}`)) continue;
    if (seen.has(host)) continue;
    seen.add(host);
    apps.push({
      host,
      name: String(sister.n || '').trim() || host,
      blurb: String(sister.p || '').trim().slice(0, 140),
    });
  }
  return apps;
}

/** Feed entries carry no link; build the plain https link with the utm source. */
function withLinks(apps, selfHost) {
  return apps.map((app) => ({ ...app, url: `https://${app.host}/?utm_source=${selfHost}` }));
}

async function fetchFeed(url) {
  const res = await fetch(url, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`feed responded with HTTP ${res.status}`);
  return res.json();
}

/** Fetch and validate the feed; null when the feed is disabled for tests. */
async function loadFresh(selfHost) {
  const url = feedUrl();
  if (feedDisabled(url)) return null;
  const apps = appsFromFeed(await fetchFeed(url), selfHost);
  if (!apps.length) throw new Error('feed listed no usable sister apps for this host');
  return apps;
}

function adopt(apps) {
  if (!apps) return;
  state.apps = apps;
  state.fetchedAt = Date.now();
}

/** Refresh a stale list without holding up the page render. */
function refreshInBackground(selfHost) {
  if (feedDisabled(feedUrl()) || Date.now() - state.errorAt < ERROR_COOLDOWN_MS) return;
  loadFresh(selfHost)
    .then(adopt)
    .catch(() => {
      state.errorAt = Date.now();
    });
}

/**
 * Resolve the sister apps for a page render: fresh cache, stale cache (with a
 * background refresh), one shared cold fetch, or the fallback links. Never
 * rejects, so a feed problem can never break a page.
 */
async function getSisterApps(selfHost) {
  const now = Date.now();
  if (state.apps && now - state.fetchedAt < CACHE_TTL_MS) return withLinks(state.apps, selfHost);
  if (state.apps) {
    refreshInBackground(selfHost);
    return withLinks(state.apps, selfHost);
  }
  if (feedDisabled(feedUrl()) || now - state.errorAt < ERROR_COOLDOWN_MS) {
    return withLinks(FALLBACK_APPS, selfHost);
  }
  if (!state.loading) {
    state.loading = loadFresh(selfHost)
      .then(adopt)
      .catch(() => {
        state.errorAt = Date.now();
      })
      .finally(() => {
        state.loading = null;
      });
  }
  await state.loading;
  return withLinks(state.apps || FALLBACK_APPS, selfHost);
}

/** Clear the in-memory cache; used by tests to pin a specific feed state. */
function resetCache() {
  state.apps = null;
  state.fetchedAt = 0;
  state.errorAt = 0;
  state.loading = null;
}

module.exports = {
  DEFAULT_FEED_URL,
  FALLBACK_APPS,
  hostFromOrigin,
  appsFromFeed,
  getSisterApps,
  resetCache,
};

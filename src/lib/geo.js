'use strict';

const EARTH_RADIUS_KM = 6371;

const toRad = (deg) => (deg * Math.PI) / 180;

/** Great-circle distance between two points, in kilometres. */
function distanceKm(aLat, aLng, bLat, bLng) {
  const dLat = toRad(bLat - aLat);
  const dLng = toRad(bLng - aLng);
  const lat1 = toRad(aLat);
  const lat2 = toRad(bLat);
  const h = Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * Human distance in metric units only.
 * Under 1 km -> metres, otherwise kilometres with one decimal under 10 km.
 */
function formatDistance(km) {
  if (km === null || km === undefined || Number.isNaN(km)) return null;
  if (km < 1) {
    const metres = Math.max(10, Math.round((km * 1000) / 10) * 10);
    return `${metres} m`;
  }
  if (km < 10) return `${(Math.round(km * 10) / 10).toFixed(1)} km`;
  return `${Math.round(km)} km`;
}

function hasCoords(listing) {
  return Boolean(listing) && Number.isFinite(listing.lat) && Number.isFinite(listing.lng) &&
    listing.lat !== null && listing.lng !== null;
}

function parseCoord(value, max) {
  if (value === null || value === undefined || value === '') return null;
  const num = Number(value);
  if (!Number.isFinite(num) || Math.abs(num) > max) return null;
  return num;
}

/** Attach distance info and sort nearest-first. Rows without coords go last. */
function sortByDistance(listings, lat, lng) {
  const withDistance = listings.map((listing) => {
    if (!hasCoords(listing)) return { ...listing, distance_km: null, distance_text: null };
    const km = distanceKm(lat, lng, listing.lat, listing.lng);
    return { ...listing, distance_km: km, distance_text: formatDistance(km) };
  });
  withDistance.sort((a, b) => {
    if (a.distance_km === null && b.distance_km === null) {
      return String(a.name).localeCompare(String(b.name));
    }
    if (a.distance_km === null) return 1;
    if (b.distance_km === null) return -1;
    return a.distance_km - b.distance_km;
  });
  return withDistance;
}

module.exports = { distanceKm, formatDistance, hasCoords, parseCoord, sortByDistance };

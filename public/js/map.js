/* Leaflet map setup. Attribution for OpenStreetMap is always shown. */
(function () {
  'use strict';

  var el = document.getElementById('map');
  if (!el || typeof L === 'undefined') return;

  var attribution =
    '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors' +
    ' &copy; <a href="https://carto.com/attributions" target="_blank" rel="noopener">CARTO</a>';

  var defaultLat = parseFloat(el.dataset.defaultLat) || -37.8136;
  var defaultLng = parseFloat(el.dataset.defaultLng) || 144.9631;
  var centerLat = parseFloat(el.dataset.centerLat);
  var centerLng = parseFloat(el.dataset.centerLng);
  var hasCenter = Number.isFinite(centerLat) && Number.isFinite(centerLng);

  var map = L.map(el, { scrollWheelZoom: false }).setView(
    hasCenter ? [centerLat, centerLng] : [defaultLat, defaultLng],
    hasCenter ? 12 : 11
  );

  L.tileLayer('https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png', {
    maxZoom: 19,
    attribution: attribution,
  }).addTo(map);

  var markers = [];

  function popupHtml(place) {
    var distance = place.distance_text ? '<br><small>' + escapeHtml(place.distance_text) + ' away</small>' : '';
    return '<a href="/place/' + encodeURIComponent(place.slug) + '">' + escapeHtml(place.name) + '</a>' + distance;
  }

  function escapeHtml(value) {
    return String(value === null || value === undefined ? '' : value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function clearMarkers() {
    markers.forEach(function (marker) { map.removeLayer(marker); });
    markers = [];
  }

  function setPlaces(places) {
    clearMarkers();
    (places || []).forEach(function (place) {
      if (!Number.isFinite(place.lat) || !Number.isFinite(place.lng)) return;
      var marker = L.marker([place.lat, place.lng]).addTo(map).bindPopup(popupHtml(place));
      markers.push(marker);
    });
    if (markers.length > 1) {
      map.fitBounds(L.featureGroup(markers).getBounds().pad(0.2));
    } else if (markers.length === 1) {
      map.setView(markers[0].getLatLng(), 14);
    }
  }

  function setCenter(lat, lng, zoom) {
    map.setView([lat, lng], zoom || 13);
  }

  // A single marker defined directly on the page (place pages).
  var markerLat = parseFloat(el.dataset.markerLat);
  var markerLng = parseFloat(el.dataset.markerLng);
  if (Number.isFinite(markerLat) && Number.isFinite(markerLng)) {
    L.marker([markerLat, markerLng])
      .addTo(map)
      .bindPopup(escapeHtml(el.dataset.markerTitle || 'This place'));
    map.setView([markerLat, markerLng], 15);
  } else {
    setPlaces(window.knmReadJson ? window.knmReadJson('near-data') : null);
  }

  window.knmMap = { map: map, setPlaces: setPlaces, setCenter: setCenter };
})();

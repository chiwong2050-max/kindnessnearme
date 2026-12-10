/* Near me: ask for location, sort by distance, and update the list and map. */
(function () {
  'use strict';

  var button = document.getElementById('near-geolocate');
  var status = document.getElementById('near-status');
  var results = document.getElementById('near-results');
  if (!button || !results) return;

  function setStatus(message) {
    if (status) status.textContent = message;
  }

  function escapeHtml(value) {
    return String(value === null || value === undefined ? '' : value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function render(places) {
    if (!places.length) {
      results.innerHTML =
        '<div class="empty"><p>No places found near you yet.</p>' +
        '<p class="muted">If you know a real place or group, please add it.</p>' +
        '<p><a class="btn btn-primary" href="/add">Add a place or group</a></p></div>';
      return;
    }
    var items = places.map(function (place) {
      var where = [place.address, place.suburb, place.state, place.postcode].filter(Boolean).join(', ');
      return '<li class="place-card"><a href="/place/' + encodeURIComponent(place.slug) + '">' +
        '<span class="place-name">' + escapeHtml(place.name) + '</span>' +
        '<span class="place-meta">' + escapeHtml(where) + '</span>' +
        (place.distance_text ? '<span class="place-distance">' + escapeHtml(place.distance_text) + ' away</span>' : '') +
        '</a></li>';
    });
    results.innerHTML = '<ul class="place-list">' + items.join('') + '</ul>';
  }

  function load(lat, lng) {
    var url = '/api/places?lat=' + encodeURIComponent(lat) + '&lng=' + encodeURIComponent(lng);
    return fetch(url, { headers: { Accept: 'application/json' } })
      .then(function (response) {
        if (!response.ok) throw new Error('Request failed');
        return response.json();
      })
      .then(function (data) {
        render(data.places || []);
        if (window.knmMap) {
          window.knmMap.setCenter(lat, lng, 13);
          window.knmMap.setPlaces(data.places || []);
        }
        setStatus('Showing ' + (data.count || 0) + ' places, nearest first.');
        if (window.history && window.history.replaceState) {
          window.history.replaceState({}, '', '/near?lat=' + lat.toFixed(4) + '&lng=' + lng.toFixed(4));
        }
      })
      .catch(function () {
        setStatus('We could not sort by distance just now. You can still type a suburb or postcode above.');
      });
  }

  button.addEventListener('click', function () {
    if (!navigator.geolocation) {
      setStatus('This device cannot share a location. Please type a suburb, city or postcode instead.');
      return;
    }
    setStatus('Asking for your location\u2026');
    navigator.geolocation.getCurrentPosition(
      function (position) {
        setStatus('Sorting places by distance\u2026');
        load(position.coords.latitude, position.coords.longitude);
      },
      function (error) {
        setStatus(
          error && error.code === 1
            ? 'No problem. Type a suburb, city or postcode above instead.'
            : 'We could not get your location. Type a suburb, city or postcode above instead.'
        );
      },
      { enableHighAccuracy: false, timeout: 10000, maximumAge: 300000 }
    );
  });
})();

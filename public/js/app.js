/* Small progressive-enhancement helpers plus PWA registration. */
(function () {
  'use strict';

  // Register the service worker so the app shell can be installed and cached.
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', function () {
      navigator.serviceWorker.register('/sw.js').catch(function () {
        /* Offline support is optional; ignore failures. */
      });
    });
  }

  // Expose a tiny helper for read-only JSON embedded in the page.
  window.knmReadJson = function (id) {
    var el = document.getElementById(id);
    if (!el) return null;
    try {
      return JSON.parse(el.textContent);
    } catch (error) {
      return null;
    }
  };
})();

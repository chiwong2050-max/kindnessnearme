/* Anonymous global kindness counter. */
(function () {
  'use strict';

  var button = document.getElementById('kindness-tap');
  var total = document.getElementById('kindness-total');
  var status = document.getElementById('kindness-status');
  if (!button || !total) return;

  var busy = false;

  button.addEventListener('click', function () {
    if (busy) return;
    busy = true;
    button.disabled = true;

    fetch('/api/kindness', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: '{}',
    })
      .then(function (response) {
        return response.json().then(function (data) {
          return { ok: response.ok, data: data };
        });
      })
      .then(function (result) {
        if (typeof result.data.total === 'number') {
          total.textContent = result.data.total.toLocaleString('en-AU');
        }
        if (status) status.textContent = result.data.message || '';
      })
      .catch(function () {
        if (status) status.textContent = 'We could not add that just now. Please try again.';
      })
      .finally(function () {
        busy = false;
        button.disabled = false;
      });
  });
})();

/* One-tap report / suggest-an-update, with an instant confirmation. */
(function () {
  'use strict';

  var form = document.querySelector('[data-report-form]');
  if (!form) return;

  var status = form.querySelector('[data-report-status]');
  var button = form.querySelector('button[type="submit"]');
  var busy = false;

  form.addEventListener('submit', function (event) {
    if (busy) return;
    event.preventDefault();
    busy = true;
    if (button) button.disabled = true;

    var data = new FormData(form);
    var payload = {
      slug: data.get('slug') || '',
      reason: data.get('reason') || '',
      note: data.get('note') || '',
      website_confirm: data.get('website_confirm') || '',
    };

    fetch('/api/report', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(payload),
    })
      .then(function (response) {
        return response.json().then(function (body) {
          return { ok: response.ok, body: body };
        }).catch(function () {
          return { ok: response.ok, body: {} };
        });
      })
      .then(function (result) {
        if (status) status.textContent = result.body.message || 'Thank you.';
        if (result.ok) form.reset();
      })
      .catch(function () {
        if (status) status.textContent = 'We could not send that just now. Please try again.';
      })
      .finally(function () {
        busy = false;
        if (button) button.disabled = false;
      });
  });
})();

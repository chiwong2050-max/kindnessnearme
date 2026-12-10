/* Share this specific place, not just the home page. */
(function () {
  'use strict';

  var root = document.querySelector('.place-page');
  if (!root) return;

  var url = root.dataset.shareUrl;
  var title = root.dataset.shareTitle;
  var status = document.getElementById('share-status');

  function setStatus(message) {
    if (status) status.textContent = message;
  }

  var encodedUrl = encodeURIComponent(url);
  var encodedTitle = encodeURIComponent(title);
  var links = {
    whatsapp: 'https://wa.me/?text=' + encodedTitle + '%20' + encodedUrl,
    facebook: 'https://www.facebook.com/sharer/sharer.php?u=' + encodedUrl,
    x: 'https://twitter.com/intent/tweet?text=' + encodedTitle + '&url=' + encodedUrl,
  };

  root.querySelectorAll('[data-share]').forEach(function (element) {
    var kind = element.dataset.share;
    if (links[kind]) {
      element.href = links[kind];
      return;
    }

    element.addEventListener('click', function () {
      if (kind === 'native') {
        if (navigator.share) {
          navigator.share({ title: title, url: url }).catch(function () { /* dismissed */ });
        } else {
          copy();
        }
        return;
      }
      if (kind === 'copy') copy();
    });
  });

  function copy() {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(url).then(function () {
        setStatus('Link copied.');
      }, function () {
        setStatus(url);
      });
    } else {
      setStatus(url);
    }
  }
})();

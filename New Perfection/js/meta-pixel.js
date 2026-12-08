'use strict';

// Meta Pixel, dataset 1864195751687018 (docs/superpowers/specs/2026-11-26-ads-tracking-design.md).
// PageView on every page. The booking conversion event is sent from
// js/booking/ad-tags.js. A first-party file, not an inline snippet, so the
// /book/ Content-Security-Policy needs no new script hash.
// A visit from a Meta ad (?fbclid=) also posts the click id to /api/meta/click,
// which keeps it in a server-set cookie that Safari does not cut to 7 days
// (docs/superpowers/specs/2026-12-08-meta-click-id-design.md).
(function (window, document) {
  // Live site only: preview hosts and `wrangler dev` must not reach the live dataset.
  if (window.location.hostname !== 'perfectionbyriri.com' || window.fbq) return;
  var fbq = window.fbq = function () {
    if (fbq.callMethod) fbq.callMethod.apply(fbq, arguments);
    else fbq.queue.push(arguments);
  };
  if (!window._fbq) window._fbq = fbq;
  fbq.push = fbq;
  fbq.loaded = true;
  fbq.version = '2.0';
  fbq.queue = [];
  var script = document.createElement('script');
  script.async = true;
  script.src = 'https://connect.facebook.net/en_US/fbevents.js';
  var first = document.getElementsByTagName('script')[0];
  if (first && first.parentNode) first.parentNode.insertBefore(script, first);
  else document.head.appendChild(script);

  try {
    fbq('init', '1864195751687018');
    fbq('track', 'PageView');
  } catch (error) { /* the pixel must never break the page */ }

  try {
    var click = /[?&]fbclid=([A-Za-z0-9_-]{1,500})(?:&|$)/.exec(window.location.search || '');
    if (click && typeof window.fetch === 'function') {
      window.fetch('/api/meta/click', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fbclid: click[1] }),
        credentials: 'same-origin',
        keepalive: true
      }).catch(function () { /* attribution only; the page never waits for it */ });
    }
  } catch (error) { /* same */ }
})(window, document);

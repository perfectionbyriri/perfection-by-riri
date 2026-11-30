'use strict';

/* Contact details (variant D) on /contact/.
   1. Map links ([data-directions="place" | "route"]) are Google first: the
      address opens the salon's Google Maps profile, "Get directions" opens a
      Google route. Those are the HTML hrefs, so they work without this script.
      A website cannot tell whether the Google Maps app is installed on an
      iPhone, so on iPhone / iPad a tap opens a small chooser instead:
      "Google Maps" (first, primary) or "Apple Maps".
   2. The weekly hours strip marks today and shows "Open today" or
      "Closed today", always in the studio's time zone (America/Los_Angeles),
      never the visitor's. Without this script the strip shows hours only. */
(() => {
  const NAME = 'Perfection by Riri';
  const ADDRESS = '18205 Alderwood Mall Pkwy A, Suite 918, Lynnwood, WA 98037';
  const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const CLOSED_DAY = 6; // Sunday

  const LINKS = {
    place: {
      google: 'https://maps.app.goo.gl/2zzJp92GvUAGifaV8', // the salon's Google Business Profile
      apple: 'https://maps.apple.com/?q=' + encodeURIComponent(NAME) + '&address=' + encodeURIComponent(ADDRESS)
    },
    route: {
      google: 'https://www.google.com/maps/dir/?api=1&destination=' + encodeURIComponent(NAME + ', ' + ADDRESS),
      apple: 'https://maps.apple.com/?daddr=' + encodeURIComponent(ADDRESS) + '&dirflg=d'
    }
  };
  const mapLinks = kind => LINKS[kind] || LINKS.place;

  /* iPhone / iPad / iPod by user agent; iPadOS in desktop mode reports
     "MacIntel" but has touch points. A Mac desktop opens Google directly. */
  const needsChooser = env => /iPhone|iPad|iPod/.test(env.userAgent || '')
    || (/^Mac/.test(env.platform || '') && (env.maxTouchPoints || 0) > 1);

  let chooser;
  function openChooser(kind, opener) {
    if (!chooser) {
      chooser = document.createElement('dialog');
      chooser.className = 'map-chooser';
      chooser.setAttribute('aria-labelledby', 'map-chooser-title');
      chooser.innerHTML = '<p class="map-chooser-title" id="map-chooser-title">Open in</p>'
        + '<a class="map-chooser-option map-chooser-primary" data-map="google" target="_blank" rel="noopener noreferrer">Google Maps</a>'
        + '<a class="map-chooser-option" data-map="apple" target="_blank" rel="noopener noreferrer">Apple Maps</a>'
        + '<button type="button" class="map-chooser-cancel">Cancel</button>';
      document.body.append(chooser);
      chooser.querySelector('.map-chooser-cancel').addEventListener('click', () => chooser.close());
      chooser.addEventListener('click', event => {
        if (event.target === chooser) chooser.close(); // tap on the backdrop
        else if (event.target.closest('.map-chooser-option')) setTimeout(() => chooser.close(), 0);
      });
      chooser.addEventListener('close', () => { if (chooser.opener && chooser.opener.isConnected) chooser.opener.focus({ preventScroll: true }); });
    }
    const links = mapLinks(kind);
    chooser.querySelectorAll('.map-chooser-option').forEach(option => {
      option.href = links[option.dataset.map];
      option.setAttribute('data-directions', kind);
    });
    chooser.opener = opener;
    chooser.showModal();
    chooser.querySelector('.map-chooser-primary').focus({ preventScroll: true });
  }

  function studioDay(date) {
    const name = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', weekday: 'short' }).format(date);
    const index = DAYS.indexOf(name);
    return { index, open: index !== CLOSED_DAY };
  }

  window.PerfectionContactDetails = { mapLinks, needsChooser, studioDay };

  if (needsChooser(navigator)) {
    document.querySelectorAll('a[data-directions]').forEach(link => {
      link.setAttribute('aria-haspopup', 'dialog');
      link.addEventListener('click', event => {
        event.preventDefault();
        openChooser(link.getAttribute('data-directions'), link);
      });
    });
  }

  const today = studioDay(new Date());
  if (today.index < 0) return;
  document.querySelectorAll('.contact-week li[data-day]').forEach(day => {
    if (Number(day.dataset.day) === today.index) day.classList.add('is-today');
  });
  const status = document.querySelector('[data-studio-status]');
  if (status) {
    status.textContent = today.open ? 'Open today' : 'Closed today';
    status.hidden = false;
  }
})();

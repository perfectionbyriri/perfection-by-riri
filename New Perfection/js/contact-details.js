'use strict';

/* Contact details (variant D) on /contact/.
   1. Direction links ([data-directions]) open a driving route: Apple Maps on
      Apple devices, Google Maps everywhere else. The HTML href is the Google
      route, so the link still works when this script never runs.
   2. The weekly hours strip marks today and shows "Open today" or
      "Closed today", always in the studio's time zone (America/Los_Angeles),
      never the visitor's. Without this script the strip shows hours only. */
(() => {
  const ADDRESS = '18205 Alderwood Mall Pkwy A, Suite 918, Lynnwood, WA 98037';
  const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const CLOSED_DAY = 6; // Sunday

  /* iPhone / iPad / iPod by user agent; any Mac by platform. iPadOS in
     desktop mode reports "MacIntel", so it is covered by the Mac rule. */
  const isApple = env => /iPhone|iPad|iPod/.test(env.userAgent || '') || /^Mac/.test(env.platform || '');

  function directionsUrl(env, address) {
    const destination = encodeURIComponent(address);
    return isApple(env)
      ? 'https://maps.apple.com/?daddr=' + destination + '&dirflg=d'
      : 'https://www.google.com/maps/dir/?api=1&destination=' + destination;
  }

  function studioDay(date) {
    const name = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', weekday: 'short' }).format(date);
    const index = DAYS.indexOf(name);
    return { index, open: index !== CLOSED_DAY };
  }

  window.PerfectionContactDetails = { directionsUrl, studioDay };

  const url = directionsUrl(navigator, ADDRESS);
  document.querySelectorAll('a[data-directions]').forEach(link => { link.href = url; });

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

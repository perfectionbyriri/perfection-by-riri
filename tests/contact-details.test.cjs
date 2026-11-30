'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { runInNewContext } = require('node:vm');
const source = readFileSync('New Perfection/js/contact-details.js', 'utf8');

const A = '18205 Alderwood Mall Pkwy A, Suite 918, Lynnwood, WA 98037';
const GOOGLE = 'https://www.google.com/maps/dir/?api=1&destination=' + encodeURIComponent(A);
const APPLE = 'https://maps.apple.com/?daddr=' + encodeURIComponent(A) + '&dirflg=d';

function load({ links = [], days = [], status = null, nav = {}, now } = {}) {
  const window = {};
  const RealDate = Date;
  const FixedDate = now ? class extends RealDate { constructor(...a) { super(...(a.length ? a : [now])); } } : RealDate;
  runInNewContext(source, {
    window,
    Intl,
    Date: FixedDate,
    navigator: { userAgent: '', platform: '', maxTouchPoints: 0, ...nav },
    document: {
      querySelectorAll: sel => sel === 'a[data-directions]' ? links : sel === '.contact-week li[data-day]' ? days : [],
      querySelector: sel => sel === '[data-studio-status]' ? status : null
    }
  });
  return window.PerfectionContactDetails;
}
const api = load();

test('iPhone gets Apple Maps driving route', () => {
  assert.equal(api.directionsUrl({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)', platform: 'iPhone', maxTouchPoints: 5 }, A), APPLE);
});

test('iPadOS reporting as Mac gets Apple Maps', () => {
  assert.equal(api.directionsUrl({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', platform: 'MacIntel', maxTouchPoints: 5 }, A), APPLE);
});

test('desktop Mac gets Apple Maps', () => {
  assert.equal(api.directionsUrl({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', platform: 'MacIntel', maxTouchPoints: 0 }, A), APPLE);
});

test('Android and Windows get Google directions', () => {
  assert.equal(api.directionsUrl({ userAgent: 'Mozilla/5.0 (Linux; Android 15; Pixel 9)', platform: 'Linux armv8l', maxTouchPoints: 5 }, A), GOOGLE);
  assert.equal(api.directionsUrl({ userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)', platform: 'Win32', maxTouchPoints: 0 }, A), GOOGLE);
});

test('studioDay uses Los Angeles time, not the visitor zone', () => {
  // Mon 00:30 in LA
  assert.deepEqual({ ...api.studioDay(new Date('2026-11-30T08:30:00Z')) }, { index: 0, open: true });
  // Sun 22:00 in LA, already Monday in UTC / New York
  assert.deepEqual({ ...api.studioDay(new Date('2026-11-30T06:00:00Z')) }, { index: 6, open: false });
  // Saturday in LA
  assert.deepEqual({ ...api.studioDay(new Date('2026-12-05T20:00:00Z')) }, { index: 5, open: true });
});

function el(day) {
  const classes = new Set();
  return { dataset: day === undefined ? {} : { day: String(day) }, href: GOOGLE, hidden: true, textContent: '',
    classList: { add: c => classes.add(c), remove: c => classes.delete(c), contains: c => classes.has(c) } };
}

test('script upgrades direction links, marks today in LA and fills the status', () => {
  const links = [el(), el()];
  const days = [0, 1, 2, 3, 4, 5, 6].map(el);
  const status = el();
  load({ links, days, status, now: '2026-11-30T06:00:00Z', // Sunday evening in LA
    nav: { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)', platform: 'iPhone', maxTouchPoints: 5 } });
  assert.deepEqual(links.map(l => l.href), [APPLE, APPLE]);
  assert.deepEqual(days.map(d => d.classList.contains('is-today')), [false, false, false, false, false, false, true]);
  assert.equal(status.hidden, false);
  assert.equal(status.textContent, 'Closed today');
});

test('script keeps the Google route on Android and reports open on a weekday', () => {
  const links = [el()];
  const status = el();
  load({ links, days: [], status, now: '2026-12-01T19:00:00Z', // Tuesday in LA
    nav: { userAgent: 'Mozilla/5.0 (Linux; Android 15; Pixel 9)', platform: 'Linux armv8l', maxTouchPoints: 5 } });
  assert.equal(links[0].href, GOOGLE);
  assert.equal(status.textContent, 'Open today');
});

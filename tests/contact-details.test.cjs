'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { runInNewContext } = require('node:vm');
const source = readFileSync('New Perfection/js/contact-details.js', 'utf8');

const A = '18205 Alderwood Mall Pkwy A, Suite 918, Lynnwood, WA 98037';
const PROFILE = 'https://maps.app.goo.gl/2zzJp92GvUAGifaV8';
const G_ROUTE = 'https://www.google.com/maps/dir/?api=1&destination=' + encodeURIComponent('Perfection by Riri, ' + A);
const A_PLACE = 'https://maps.apple.com/?q=' + encodeURIComponent('Perfection by Riri') + '&address=' + encodeURIComponent(A);
const A_ROUTE = 'https://maps.apple.com/?daddr=' + encodeURIComponent(A) + '&dirflg=d';
const IPHONE = { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)', platform: 'iPhone', maxTouchPoints: 5 };
const IPAD_AS_MAC = { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', platform: 'MacIntel', maxTouchPoints: 5 };
const MAC = { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', platform: 'MacIntel', maxTouchPoints: 0 };
const ANDROID = { userAgent: 'Mozilla/5.0 (Linux; Android 15; Pixel 9)', platform: 'Linux armv8l', maxTouchPoints: 5 };
const WINDOWS = { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)', platform: 'Win32', maxTouchPoints: 0 };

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

test('Google is the default: the address opens the salon profile, directions open a Google route', () => {
  assert.deepEqual({ ...api.mapLinks('place') }, { google: PROFILE, apple: A_PLACE });
  assert.deepEqual({ ...api.mapLinks('route') }, { google: G_ROUTE, apple: A_ROUTE });
});

test('only iPhone and iPad get the Google / Apple Maps chooser', () => {
  assert.equal(api.needsChooser(IPHONE), true);
  assert.equal(api.needsChooser(IPAD_AS_MAC), true);
  assert.equal(api.needsChooser(MAC), false);
  assert.equal(api.needsChooser(ANDROID), false);
  assert.equal(api.needsChooser(WINDOWS), false);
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
  return { dataset: day === undefined ? {} : { day: String(day) }, hidden: true, textContent: '',
    classList: { add: c => classes.add(c), remove: c => classes.delete(c), contains: c => classes.has(c) } };
}

function link(kind, href) {
  const attrs = { 'data-directions': kind };
  const handlers = {};
  return { href, attrs, handlers,
    getAttribute: n => attrs[n] ?? null, setAttribute: (n, v) => { attrs[n] = String(v); },
    addEventListener: (n, h) => { handlers[n] = h; } };
}

test('on iPhone the map links open the chooser instead of navigating', () => {
  const links = [link('place', PROFILE), link('route', G_ROUTE)];
  load({ links, now: '2026-12-01T19:00:00Z', nav: IPHONE });
  assert.deepEqual(links.map(l => l.href), [PROFILE, G_ROUTE], 'hrefs stay Google');
  assert.deepEqual(links.map(l => l.attrs['aria-haspopup']), ['dialog', 'dialog']);
  assert.equal(typeof links[0].handlers.click, 'function');
});

test('on desktop and Android the map links go straight to Google', () => {
  for (const nav of [ANDROID, MAC, WINDOWS]) {
    const links = [link('place', PROFILE), link('route', G_ROUTE)];
    load({ links, now: '2026-12-01T19:00:00Z', nav });
    assert.deepEqual(links.map(l => l.href), [PROFILE, G_ROUTE]);
    assert.deepEqual(links.map(l => l.attrs['aria-haspopup'] ?? null), [null, null]);
    assert.equal(links[0].handlers.click, undefined);
  }
});

test('today mark and status use Los Angeles time', () => {
  const days = [0, 1, 2, 3, 4, 5, 6].map(el);
  const status = el();
  load({ days, status, now: '2026-11-30T06:00:00Z', nav: ANDROID }); // Sunday evening in LA
  assert.deepEqual(days.map(d => d.classList.contains('is-today')), [false, false, false, false, false, false, true]);
  assert.equal(status.hidden, false);
  assert.equal(status.textContent, 'Closed today');
  const status2 = el();
  load({ status: status2, now: '2026-12-01T19:00:00Z', nav: ANDROID }); // Tuesday in LA
  assert.equal(status2.textContent, 'Open today');
});

test('the phone cell is labelled "Call" only (owner request, no "or text")', () => {
  const html = readFileSync('New Perfection/contact/index.html', 'utf8');
  assert.match(html, /<p class="contact-label">Call<\/p>/);
  assert.doesNotMatch(html, /Call or text/i);
});

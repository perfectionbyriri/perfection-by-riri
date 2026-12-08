import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const SITE = path.join(ROOT, 'New Perfection');
const read = (relative) => fs.readFileSync(path.join(SITE, relative), 'utf8');

function htmlPages(dir = SITE) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return htmlPages(full);
    return entry.name === 'index.html' ? [path.relative(SITE, full)] : [];
  });
}

const trackedPages = htmlPages().filter((page) => read(page).includes('js/analytics.js'));

test('every page that loads analytics.js also loads meta-pixel.js, after it', () => {
  assert.equal(trackedPages.length, 9, trackedPages.join(', '));
  for (const page of trackedPages) {
    const html = read(page);
    const pixel = html.search(/<script src="[./]*js\/meta-pixel\.js" defer><\/script>/);
    assert.ok(pixel > -1, `${page} loads meta-pixel.js with defer`);
    assert.ok(pixel > html.indexOf('js/analytics.js'), `${page} loads meta-pixel.js after analytics.js`);
    assert.equal(html.match(/meta-pixel\.js/g).length, 1, `${page} loads meta-pixel.js once`);
  }
});

test('meta-pixel.js inits dataset 1864195751687018 and tracks PageView once', () => {
  const source = read('js/meta-pixel.js');
  assert.match(source, /'init', '1864195751687018'/);
  assert.equal(source.match(/'track', 'PageView'/g)?.length, 1);
  assert.match(source, /https:\/\/connect\.facebook\.net\/en_US\/fbevents\.js/);
  assert.doesNotMatch(source, /Schedule|Purchase/);
});

// The Google tag G-9T26E3J0XS already loads Google Ads AW-16731910684 as a
// destination (Tag Assistant, 2026-11-26). A second config would double the
// Ads page hits, so the site sends only the conversion event.
test('analytics.js adds no Google Ads config of its own', () => {
  assert.doesNotMatch(read('js/analytics.js'), /AW-16731910684|'config'/);
  assert.equal(runScript('js/analytics.js', 'perfectionbyriri.com').gtagCalls.length, 0);
});

test('book/confirmed/ never calls fireConfirmation', () => {
  for (const file of ['js/booking/confirmed.js', 'book/confirmed/index.html']) {
    const source = read(file);
    assert.doesNotMatch(source, /fireConfirmation|'conversion'|Schedule/, file);
  }
});

test('the inline Google tag in book/index.html is unchanged', () => {
  const inline = [...read('book/index.html').matchAll(/<script>([\s\S]*?)<\/script>/g)].map((match) => match[1]);
  const googleTag = inline.filter((body) => body.includes("gtag('config', 'G-9T26E3J0XS')"));
  assert.equal(googleTag.length, 1, 'one inline Google tag');
  for (const body of inline) assert.doesNotMatch(body, /AW-|fbq/);
});

// Review fix: preview hosts and `wrangler dev` must not send events to the live
// dataset or Ads account. Same rule as the inline GA4 tag in book/index.html.
function runScript(file, hostname, { search = '', fetch } = {}) {
  const gtagCalls = [];
  const fetchCalls = [];
  const head = { appendChild() {} };
  const document = { head, getElementsByTagName: () => [], createElement: () => ({}), addEventListener() {} };
  const window = {
    location: { hostname, search }, gtag: (...args) => gtagCalls.push(args),
    fetch: fetch ?? ((...args) => { fetchCalls.push(args); return Promise.resolve({}); })
  };
  const context = vm.createContext({ window, document, location: window.location, JSON });
  vm.runInContext(read(file), context);
  return { window, gtagCalls, fetchCalls };
}

test('meta-pixel.js runs only on perfectionbyriri.com', () => {
  for (const host of ['localhost', 'perfection-by-riri-preview.example.workers.dev', 'perfectionbyriri.beauty']) {
    assert.equal(runScript('js/meta-pixel.js', host).window.fbq, undefined, host);
  }
  const live = runScript('js/meta-pixel.js', 'perfectionbyriri.com').window;
  assert.equal(JSON.stringify(live.fbq.queue.map((args) => Array.from(args))), JSON.stringify([['init', '1864195751687018'], ['track', 'PageView']]));
});

// Server-set click cookie (docs/superpowers/specs/2026-12-08-meta-click-id-design.md).
test('meta-pixel.js posts a Meta ad click id to /api/meta/click, once, live site only', () => {
  const live = runScript('js/meta-pixel.js', 'perfectionbyriri.com', { search: '?utm_source=fb&fbclid=IwAR0abc_DEF-123&x=1' });
  assert.equal(live.fetchCalls.length, 1);
  const [url, init] = live.fetchCalls[0];
  assert.equal(url, '/api/meta/click');
  assert.equal(init.method, 'POST');
  assert.equal(init.credentials, 'same-origin');
  assert.equal(init.keepalive, true);
  assert.equal(init.headers['Content-Type'], 'application/json');
  assert.equal(init.body, JSON.stringify({ fbclid: 'IwAR0abc_DEF-123' }));

  assert.equal(runScript('js/meta-pixel.js', 'perfectionbyriri.com', { search: '?utm_source=fb' }).fetchCalls.length, 0);
  assert.equal(runScript('js/meta-pixel.js', 'perfectionbyriri.com', { search: '?fbclid=a%20b' }).fetchCalls.length, 0);
  assert.equal(runScript('js/meta-pixel.js', 'localhost', { search: '?fbclid=IwAR0abc' }).fetchCalls.length, 0);
});

test('a failing click post never breaks the pixel', () => {
  const rejecting = runScript('js/meta-pixel.js', 'perfectionbyriri.com', { search: '?fbclid=IwAR0abc', fetch: () => Promise.reject(new Error('offline')) });
  assert.equal(JSON.stringify(rejecting.window.fbq.queue.map((args) => Array.from(args))), JSON.stringify([['init', '1864195751687018'], ['track', 'PageView']]));
  const throwing = runScript('js/meta-pixel.js', 'perfectionbyriri.com', { search: '?fbclid=IwAR0abc', fetch: () => { throw new Error('blocked'); } });
  assert.equal(typeof throwing.window.fbq, 'function');
});

// Meta Contact on tel: clicks (docs/superpowers/specs/2026-11-29-meta-funnel-capi-design.md).
function runAnalyticsClick(href, { withGtag = true } = {}) {
  const gtagCalls = [];
  const fbqCalls = [];
  let listener = null;
  const document = { addEventListener: (type, fn) => { if (type === 'click') listener = fn; } };
  const window = { location: { hostname: 'perfectionbyriri.com' }, fbq: (...args) => fbqCalls.push(args) };
  if (withGtag) window.gtag = (...args) => gtagCalls.push(args);
  vm.runInContext(read('js/analytics.js'), vm.createContext({ window, document }));
  const link = {
    href: `https://perfectionbyriri.com/${href}`,
    hasAttribute: () => false,
    getAttribute: (name) => (name === 'href' ? href : null),
    closest: (selector) => (selector === 'a[href]' ? link : null)
  };
  listener({ target: { closest: link.closest } });
  return { gtagCalls: JSON.parse(JSON.stringify(gtagCalls)), fbqCalls: JSON.parse(JSON.stringify(fbqCalls)) };
}

test('a tel: click sends Meta Contact once and still sends GA4 phone_click', () => {
  const { gtagCalls, fbqCalls } = runAnalyticsClick('tel:+14258450045');
  assert.deepEqual(fbqCalls, [['track', 'Contact']]);
  assert.equal(gtagCalls[0][1], 'phone_click');
});

test('Meta Contact still fires when the Google tag is blocked', () => {
  assert.deepEqual(runAnalyticsClick('tel:+14258450045', { withGtag: false }).fbqCalls, [['track', 'Contact']]);
});

test('a non-tel click sends no Meta event', () => {
  assert.deepEqual(runAnalyticsClick('faq/').fbqCalls, []);
});

test('main.js sends ViewContent and InitiateCheckout next to the GA4 funnel events', () => {
  const source = read('js/booking/main.js');
  const views = source.match(/trackFunnel\('booking_view_service'[^\n]*\n[^\n]*sendMetaFunnel\('ViewContent'/g) ?? [];
  assert.equal(views.length, (source.match(/trackFunnel\('booking_view_service'/g) ?? []).length);
  assert.ok(views.length >= 2, 'service select and deep link');
  assert.match(source, /trackFunnel\('booking_begin_checkout'[^\n]*\n[^\n]*sendMetaFunnel\('InitiateCheckout'/);
});

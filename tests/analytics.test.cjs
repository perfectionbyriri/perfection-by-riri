'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { runInNewContext } = require('node:vm');
const source = readFileSync('New Perfection/js/analytics.js', 'utf8');

function setup() {
  let listener;
  const calls = [];
  const window = { gtag: (...args) => calls.push(args) };
  runInNewContext(source, {
    window,
    document: { addEventListener: (name, handler) => { if (name === 'click') listener = handler; } }
  });
  function click(href, attrs = {}) {
    const link = {
      href,
      getAttribute: name => (name === 'href' ? href : attrs[name] ?? null),
      hasAttribute: name => name in attrs,
      closest: () => ({ id: 'contact-details', tagName: 'SECTION' })
    };
    listener({ target: { closest: () => link } });
  }
  return { click, calls };
}

test('a data-directions link fires directions_click whatever its href', () => {
  const h = setup();
  h.click('https://maps.apple.com/?daddr=x&dirflg=d', { 'data-directions': '' });
  h.click('https://www.google.com/maps/dir/?api=1&destination=x', { 'data-directions': '' });
  assert.deepEqual(h.calls.map(c => c[1]), ['directions_click', 'directions_click']);
});

test('the existing Google place link still fires directions_click', () => {
  const h = setup();
  h.click('https://maps.app.goo.gl/2zzJp92GvUAGifaV8');
  assert.deepEqual(h.calls.map(c => c[1]), ['directions_click']);
});

test('phone links fire phone_click and plain links fire nothing', () => {
  const h = setup();
  h.click('tel:+14258450045');
  h.click('https://www.instagram.com/perfection.byriri');
  assert.deepEqual(h.calls.map(c => c[1]), ['phone_click']);
});

test('a chooser trigger (aria-haspopup) does not count; the chosen map link does', () => {
  const h = setup();
  h.click('https://maps.app.goo.gl/2zzJp92GvUAGifaV8', { 'data-directions': 'place', 'aria-haspopup': 'dialog' });
  assert.deepEqual(h.calls.map(c => c[1]), []);
  h.click('https://maps.apple.com/?daddr=x&dirflg=d', { 'data-directions': 'route' });
  assert.deepEqual(h.calls.map(c => c[1]), ['directions_click']);
});

'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { runInNewContext } = require('node:vm');
const source = readFileSync('New Perfection/js/page-entry.js', 'utf8');

/* Scroll freezes on desktop (2026-11-30): animating `filter: blur()` on whole
   sections forces the browser to re-raster them on every frame while they
   reveal during scroll (4–8x more raster work measured in Chromium). The
   reveal must animate only opacity and transform. */
function run() {
  const frames = [];
  const makeEl = (tag, children = [], cls = '') => ({
    tagName: tag, className: cls, children, style: {},
    matches: sel => sel.split(',').map(s => s.trim()).includes('.' + cls),
    closest: () => null, querySelector: () => null,
    getBoundingClientRect: () => ({ top: 0, bottom: 100 }),
    classList: { contains: () => false },
    animate(f) { frames.push(...f); return { finished: { then() {} }, cancel() {}, finish() {} }; }
  });
  const heading = makeEl('DIV', [makeEl('P'), makeEl('H2'), makeEl('P')], 'head');
  const section = makeEl('SECTION', [], 'block');
  const header = makeEl('HEADER', [], 'site-header');
  class Element {}
  Element.prototype.animate = () => {};
  const window = { matchMedia: () => ({ matches: false, addEventListener() {} }), addEventListener() {}, innerWidth: 1440, innerHeight: 900 };
  runInNewContext(source, {
    window, Element, clearTimeout() {},
    IntersectionObserver: class { observe() {} unobserve() {} disconnect() {} },
    document: {
      documentElement: { classList: { contains: () => true, remove() {} } },
      addEventListener() {},
      querySelector: sel => (sel === '.site-header' ? header : null),
      querySelectorAll: () => [heading, section]
    }
  });
  window.IntersectionObserver = true;
  window.PerfectionPageEntry.init({ headingTargets: '.head', targets: '.head, .block' });
  return frames;
}

test('reveal animations never animate filter (no blur during scroll)', () => {
  const frames = run();
  assert.ok(frames.length > 0, 'expected reveal keyframes to be produced');
  assert.deepEqual(frames.filter(f => 'filter' in f), []);
});

test('reveal still fades and rises sections and headings', () => {
  const frames = run();
  assert.ok(frames.some(f => f.opacity === 0 && /translateY\(/.test(f.transform || '')), 'expected a fade-and-rise keyframe');
});

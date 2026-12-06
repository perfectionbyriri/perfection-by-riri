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

/* Forced reflow (Lighthouse, PMU 2026-12-06, 47 ms at page-entry.js:142):
   reading getBoundingClientRect() between reveal() calls makes the browser
   recompute layout for every target. All reads must happen before any
   reveal animation starts. */
test('initial pass reads every target position before starting any reveal', () => {
  const log = [];
  const makeEl = (name, top) => ({
    tagName: 'SECTION', className: 'block', children: [], style: {},
    matches: () => false, closest: () => null, querySelector: () => null,
    getBoundingClientRect: () => { log.push('read ' + name); return { top, bottom: top + 100 }; },
    classList: { contains: () => false },
    animate() { log.push('animate ' + name); return { finished: { then() {} }, cancel() {}, finish() {} }; }
  });
  // Three targets above the 70% line (revealed at once) and one below (observed).
  const targets = [makeEl('a', 0), makeEl('b', 100), makeEl('c', 200), makeEl('d', 2000)];
  const header = { style: {}, animate() { return { finished: { then() {} }, cancel() {}, finish() {} }; } };
  class Element {}
  Element.prototype.animate = () => {};
  const observed = [];
  const window = { matchMedia: () => ({ matches: false, addEventListener() {} }), addEventListener() {}, innerWidth: 1440, innerHeight: 900 };
  runInNewContext(source, {
    window, Element, clearTimeout() {},
    IntersectionObserver: class { observe(el) { observed.push(el); } unobserve() {} disconnect() {} },
    document: {
      documentElement: { classList: { contains: () => true, remove() {} } },
      addEventListener() {},
      querySelector: sel => (sel === '.site-header' ? header : null),
      querySelectorAll: () => targets
    }
  });
  window.IntersectionObserver = true;
  window.PerfectionPageEntry.init({ targets: '.block' });
  const lastRead = log.map(e => e.startsWith('read')).lastIndexOf(true);
  const firstAnimate = log.findIndex(e => e.startsWith('animate'));
  assert.ok(firstAnimate > -1, 'expected targets above the fold to be revealed');
  assert.ok(lastRead < firstAnimate, 'reads interleaved with reveals: ' + log.join(', '));
  assert.deepEqual(observed, [targets[3]], 'only the target below the fold is observed');
});

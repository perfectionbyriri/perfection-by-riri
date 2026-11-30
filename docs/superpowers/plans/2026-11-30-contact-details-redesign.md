# Contact Details Redesign (Variant D) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the `/contact/` "Contact & Location" table with variant D. The address is a large tappable headline that opens a route in Apple Maps or Google Maps. Below it, a three-cell row shows phone, Instagram and a weekly hours strip with today's state in Los Angeles time.

**Architecture:**
- **Markup and styles:** static markup in `contact/index.html`, styled in `css/contact.css`.
- **Behaviour:** a new focused script, `js/contact-details.js`. It upgrades the direction links per device and marks today in LA time.
- **Testability:** the script exposes pure helpers on `window.PerfectionContactDetails`, so `node:vm` tests can call them, as `tests/pmu-results.test.cjs` does.
- **Analytics:** `js/analytics.js` learns `data-directions`.

**Tech Stack:** Static HTML/CSS, vanilla JS (no build), `node:test` + `node:vm`, Playwright for browser checks.

**Spec:** `docs/superpowers/specs/2026-11-30-contact-details-redesign-design.md`

## Global Constraints

- Address, verbatim: `18205 Alderwood Mall Pkwy A, Suite 918, Lynnwood, WA 98037`.
- Phone: `(425) 845 0045`, `tel:+14258450045`.
- Instagram: `@perfection.byriri`, `https://www.instagram.com/perfection.byriri`.
- Hours: Mon–Sat 10:00 AM–5:00 PM; Sun closed. The strip shows `10–5` / `Closed`.
- Google URL (also the no-JS `href`): `https://www.google.com/maps/dir/?api=1&destination=` + `encodeURIComponent(address)`.
- Apple URL: `https://maps.apple.com/?daddr=` + `encodeURIComponent(address)` + `&dirflg=d`.
- Direction links: `data-directions`, `target="_blank" rel="noopener noreferrer"`.
- Time zone: `America/Los_Angeles`. Never use the visitor's local zone.
- Files touched: `New Perfection/contact/index.html`, `css/contact.css`, `js/contact.js` (reveal selectors only), new `js/contact-details.js`, `js/analytics.js`, new tests in `tests/`.
- No photos, no iframe, no third-party map scripts. Respect `prefers-reduced-motion`.

## Review Focus

1. **A visitor in another time zone** (for example New York at 1 AM Monday, which is still Sunday in LA) must see "Closed today", with Sunday marked. This is pinned in Task 1.
2. **An iPad that reports itself as a Mac** (`Macintosh` UA, `maxTouchPoints` 5) must get Apple Maps. This is pinned in Task 1.
3. **No JavaScript:** the address must still link to the Google route, and the strip must show the hours with no "today" mark and no status label. This is checked with Playwright in Task 3.
4. **Tracking:** the new links (any `href`) must fire GA4 `directions_click`. The old `maps.app.goo.gl` links elsewhere must still fire it. This is pinned in Task 2.
5. **Small phones (320px):** the long address must wrap without horizontal overflow, and the 7-day strip must fit. This is checked with Playwright in Task 3.

---

### Task 1: `js/contact-details.js` — routing and today state

**Files:**
- Create: `New Perfection/js/contact-details.js`
- Test: `tests/contact-details.test.cjs`

**Interfaces:**
- Produces:
  - `window.PerfectionContactDetails = { directionsUrl(env, address) -> string, studioDay(date) -> { index: 0..6 (0 = Mon), open: boolean } }`.
  - `env` is `{ userAgent: string, platform: string, maxTouchPoints: number }`.
  - DOM contract, consumed by Task 3's markup:
    - links `a[data-directions]` get their `href` set to `directionsUrl(navigator, ADDRESS)`;
    - `.contact-week li[data-day="0..6"]` gets `is-today` on the LA weekday;
    - `[data-studio-status]` gets the text `Open today` or `Closed today` and the attribute `hidden` removed.

- [ ] **Step 1: Write the failing tests** in `tests/contact-details.test.cjs`. Load the source with `runInNewContext`, with stubs `window = {}` and a `document` whose `querySelectorAll` returns `[]` and whose `querySelector` returns `null`, then read `window.PerfectionContactDetails`.

```js
const A = '18205 Alderwood Mall Pkwy A, Suite 918, Lynnwood, WA 98037';
test('iPhone gets Apple Maps driving route', () => {
  assert.equal(api.directionsUrl({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)', platform: 'iPhone', maxTouchPoints: 5 }, A),
    'https://maps.apple.com/?daddr=' + encodeURIComponent(A) + '&dirflg=d');
});
test('iPadOS reporting as Mac gets Apple Maps', () => {
  assert.match(api.directionsUrl({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', platform: 'MacIntel', maxTouchPoints: 5 }, A), /^https:\/\/maps\.apple\.com\//);
});
test('desktop Mac gets Apple Maps', () => {
  assert.match(api.directionsUrl({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', platform: 'MacIntel', maxTouchPoints: 0 }, A), /^https:\/\/maps\.apple\.com\//);
});
test('Android and Windows get Google directions', () => {
  const g = 'https://www.google.com/maps/dir/?api=1&destination=' + encodeURIComponent(A);
  assert.equal(api.directionsUrl({ userAgent: 'Mozilla/5.0 (Linux; Android 15; Pixel 9)', platform: 'Linux armv8l', maxTouchPoints: 5 }, A), g);
  assert.equal(api.directionsUrl({ userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)', platform: 'Win32', maxTouchPoints: 0 }, A), g);
});
test('studioDay uses Los Angeles time, not the visitor zone', () => {
  // 2026-11-30 08:30 UTC = Mon 00:30 in LA
  assert.deepEqual({ ...api.studioDay(new Date('2026-11-30T08:30:00Z')) }, { index: 0, open: true });
  // 2026-11-30 06:00 UTC = Sun 22:00 in LA (already Monday in New York/UTC)
  assert.deepEqual({ ...api.studioDay(new Date('2026-11-30T06:00:00Z')) }, { index: 6, open: false });
  // Saturday in LA
  assert.deepEqual({ ...api.studioDay(new Date('2026-12-05T20:00:00Z')) }, { index: 5, open: true });
});
test('script enhances links, marks today and fills status', () => { /* stub 2 links, 7 li with dataset.day, a status el; assert hrefs set, exactly one li.classList has is-today, status.hidden === false */ });
```

- [ ] **Step 2: Run the tests and confirm they fail.** Run `node --test tests/contact-details.test.cjs`. Expected: FAIL, because the file is missing.

- [ ] **Step 3: Implement `New Perfection/js/contact-details.js`.**
  - Use a `'use strict'` IIFE, the same style as `js/lash-lift.js`.
  - Apple detection: `/iPhone|iPad|iPod/` in the UA, **or** `platform` starts with `Mac`.
  - `studioDay`: use `Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', weekday: 'short' })`, then map `Mon`…`Sun` to 0…6. `open` is `index !== 6`. It reflects open *today*, not the current hour, as the spec says.
  - Then apply the DOM contract and set `window.PerfectionContactDetails`.
  - Guard every lookup.

- [ ] **Step 4: Run the tests and confirm they pass.** Run `node --test tests/contact-details.test.cjs`. Expected: all pass.

- [ ] **Step 5: Commit.** Message: `feat(contact): directions per device and LA today state`.

### Task 2: Analytics — `data-directions` fires `directions_click`

**Files:**
- Modify: `New Perfection/js/analytics.js` (the `directions_click` line)
- Test: `tests/analytics.test.cjs`

**Interfaces:**
- Consumes: the `data-directions` attribute from Task 1's DOM contract.

- [ ] **Step 1: Write the failing tests.**
  - Run `analytics.js` in a vm context. Capture the document `click` listener, and stub `window.gtag` to record calls.
  - Dispatch a fake event whose `target.closest('a[href]')` returns a link stub with `hasAttribute`, `getAttribute`, `href` and `closest`.
  - `data-directions` link with `href` `https://maps.apple.com/?daddr=x` → `gtag('event', 'directions_click', …)`.
  - Link with `href` `https://maps.app.goo.gl/2zzJp92GvUAGifaV8` and no attribute → `directions_click` (regression).
  - `tel:` link → `phone_click`. Plain link → no call.

- [ ] **Step 2: Run the tests and confirm they fail.** Run `node --test tests/analytics.test.cjs`. Expected: the first case FAILS.

- [ ] **Step 3: Implement.** Change the condition to `link.hasAttribute('data-directions') || link.href.startsWith('https://maps.app.goo.gl/2zzJp92GvUAGifaV8')`.

- [ ] **Step 4: Run the tests and confirm they pass.** Run `node --test tests/analytics.test.cjs`. Expected: all pass.

- [ ] **Step 5: Commit.** Message: `fix(analytics): count data-directions links as directions_click`.

### Task 3: Markup, styles and browser verification

**Files:**
- Modify: `New Perfection/contact/index.html` (replace the `section.contact-details` block; add `<script src="../js/contact-details.js" defer></script>` after `contact.js`)
- Modify: `New Perfection/css/contact.css` (replace the `.contact-columns` / `.contact-info-*` / `.contact-column*` rules and their responsive overrides with the variant D rules)
- Modify: `New Perfection/js/contact.js` (the `PerfectionPageEntry.init` selectors: replace `.contact-columns` with `.contact-statement, .contact-row`)

**Interfaces:**
- Consumes: Task 1's DOM contract (`a[data-directions]`, `.contact-week li[data-day]`, `[data-studio-status][hidden]`).

- [ ] **Step 1: Replace the section markup.** Use the variant D mockup structure. Classes and copy:
  - `.contact-details` → `.container`, with:
    - `p.contact-eyebrow` "Studio details · Find the studio";
    - a visually hidden `h2#contact-details-title` "Contact &amp; Location".
  - `.contact-statement`, containing:
    - `address` > `a.contact-addr[data-directions]`, with the text "18205 Alderwood Mall Pkwy A,<br><em>Suite 918, Lynnwood.</em>" and `aria-label` "Get directions to Perfection by Riri, 18205 Alderwood Mall Pkwy A, Suite 918, Lynnwood, WA 98037";
    - `a.contact-dir[data-directions]` "Get directions", with the circular arrow `span.contact-arrow` holding an inline SVG.
  - `.contact-row`: three `.contact-cell` cells:
    - Call or text → `tel:` link;
    - Instagram → IG link;
    - Hours → `span[data-studio-status][hidden]` and `ol.contact-week` with 7 `li[data-day]`. Each `li` has `<span>Mon</span><b>10–5</b>`, and Sun has `<b>Closed</b>`. Each `li` has an `aria-label` such as "Monday 10:00 AM to 5:00 PM".
  - `p.contact-langs`: "Appointments in English, Russian or Ukrainian · Lynnwood, WA 98037".
  - Every `data-directions` `href` is the Google URL from the Global Constraints.

- [ ] **Step 2: Port the variant D styles** from the mockup (scratchpad `mkmock2.py`, `V['d']` plus `WEEKCSS` plus `COMMON`) into `css/contact.css`.
  - Rename `mk*` classes to `contact-*`.
  - Today mark: `li.is-today`.
  - At 900px and below, use a single column.
  - Wrap hover-only arrow fills in `@media (hover:hover) and (pointer:fine)`.
  - Add the arrow selectors to the `prefers-reduced-motion` block.
  - Update the `motion-armed` opacity selectors to the new class names.

- [ ] **Step 3: Load the script and update the reveal selectors** in `contact.js`, as listed under Files.

- [ ] **Step 4: Run the unit tests and syntax check.** Run `node --test tests/*.test.cjs tests/booking/*.test.mjs` and `node --check` on the changed JS. Expected: all pass, with 580 + new tests.

- [ ] **Step 5: Run the Playwright checks** against `python3 -m http.server` (root `New Perfection`), on `/contact/`. Expected:
  - at 1280, 900, iPhone 13 and 320px: no horizontal overflow and no console errors;
  - the iPhone 13 device profile gives `a.contact-addr` an `href` starting with `https://maps.apple.com/?daddr=`;
  - Pixel 7 and desktop Chromium get `https://www.google.com/maps/dir/?api=1&destination=`;
  - with JavaScript off: Google `href`, no `li.is-today`, and the status is hidden;
  - with `timezoneId: 'America/New_York'` and the clock at `2026-11-30T05:30:00Z` (Sun 21:30 LA): Sunday is marked and the status reads "Closed today";
  - clicking `a.contact-addr` with a stubbed `gtag` records `directions_click`.

- [ ] **Step 6: Commit.** Message: `feat(contact): variant D contact details block`.

### Task 4: Ship

- [ ] **Step 1: Push and open the PR.** Push `claude/sleepy-cori-268gur` and open a PR to `main` with the four template sections and the screenshots evidence. Do not merge; the owner merges.

- [ ] **Step 2: Update the passport.** On the `project-context` branch, add a `context/site.md` entry: PR link, "awaiting merge", and that `directions_click` now also matches `data-directions`. Update project-context PR #5, or open a new one if #5 is merged.

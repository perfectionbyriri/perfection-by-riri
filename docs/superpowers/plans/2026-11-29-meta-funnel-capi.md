# Meta Funnel Events and Conversions API Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Send Meta `ViewContent`, `InitiateCheckout`, `Contact` from the browser, and a server-side `Schedule` through the Conversions API for every confirmed paid booking.

**Architecture:** A pure Worker module `worker/src/meta-capi.js` builds and posts the CAPI event; `worker/src/app.js` calls it through `ctx.waitUntil` after a successful `POST /api/booking/appointments`. Browser funnel events extend `New Perfection/js/booking/ad-tags.js` and are called next to the existing GA4 funnel events.

**Tech Stack:** Cloudflare Worker (ES modules, Web Crypto `crypto.subtle.digest`), vanilla browser JS, `node --test`, Playwright for the browser check.

**Spec:** `docs/superpowers/specs/2026-11-29-meta-funnel-capi-design.md`

## Global Constraints

- Pixel / dataset ID `1864195751687018`; CAPI endpoint `https://graph.facebook.com/<META_GRAPH_VERSION>/1864195751687018/events`.
- Secret `META_CAPI_TOKEN` (already set in Cloudflare); vars `META_GRAPH_VERSION`, `META_TEST_EVENT_CODE` (optional).
- CAPI sends only when `ENVIRONMENT=production`, `SETMORE_MOCK_MODE=false`, `PAYMENTS_MOCK_MODE=false`, and the token is non-empty.
- Conversion rule (same as pixel/GA4): `booking.status === 'CONFIRMED'` and `deposit.status` in `captured`, `none`.
- `event_id` = Setmore booking id, `event_name: 'Schedule'`, `action_source: 'website'`, `event_source_url: 'https://perfectionbyriri.com/book/'`, `currency: 'USD'`.
- Hashing: SHA-256 hex, lowercase. `em` = trimmed lowercase email. `ph` = digits only with US country code (`1` + 10 digits).
- One attempt, 3000 ms timeout, never throws, logs only booking id and HTTP status.
- No contact data in logs, KV, `dataLayer`, or pixel events. No first/last name to Meta.
- Test command: `node --test tests/*.test.cjs tests/booking/*.test.mjs`.
- Branch `claude/dazzling-shannon-7jkxc1` (recreated from `main` 2026-11-29); merge to `main` only by the owner.

## Review Focus

- Meta answers 400 (bad token, wrong version): booking response still 201, one `meta_capi_failed` log with the status, no retry. Test in Task 1.
- Meta hangs: the request is aborted at 3000 ms and the booking response was never delayed. Test in Task 1 (abort) and Task 2 (waitUntil, not awaited).
- Idempotent replay of the same booking POST: a second `Schedule` with the same `event_id` is acceptable (Meta deduplicates on `event_name` + `event_id`); no crash. Test in Task 2.
- Request without `_fbp`/`_fbc` cookies or `User-Agent`: those `user_data` keys are omitted, not sent empty. Test in Task 1.
- Back and forth between steps 3 and 4: one `InitiateCheckout` per idempotency key, not one per render. Test in Task 3.

---

### Task 1: CAPI module and config

**Files:**
- Create: `worker/src/meta-capi.js`
- Modify: `worker/src/config.js` (add three keys), `.env.example`, `wrangler.jsonc` (production `vars`: `META_GRAPH_VERSION`)
- Test: `tests/booking/meta-capi.test.mjs` (new); `tests/booking/router.test.mjs` `.env.example` test must stay green

**Interfaces:**
- Produces (`meta-capi.js`):
  - `export const META_PIXEL_ID = '1864195751687018'`
  - `export async function sha256Hex(text: string): Promise<string>`
  - `export function normalizePhoneForMeta(phone: string): string|null` — digits; 10 → `'1' + digits`; 11 starting `1` → digits; else `null`.
  - `export function readCookie(header: string|null, name: string): string|null`
  - `export async function buildScheduleEvent({ bookingId, serviceId, valueCents, email, phone, ip, userAgent, cookieHeader, now }): Promise<object>`
  - `export function capiEnabled(config): boolean`
  - `export async function sendScheduleEvent(event, { fetch, token, graphVersion, testEventCode, log, timeoutMs = 3000 }): Promise<void>`
- Config fields: `metaCapiToken` (`META_CAPI_TOKEN`, default `''`), `metaGraphVersion` (`META_GRAPH_VERSION`, default chosen in Step 1), `metaTestEventCode` (`META_TEST_EVENT_CODE`, default `''`).

- [ ] **Step 1: Pick the Graph API version.** Read Meta's Graph API changelog (developers.facebook.com/docs/graph-api/changelog) and use the newest version that is not marked deprecated. Record it in the ledger; use it as the config default and the `wrangler.jsonc` production value.

- [ ] **Step 2: Failing tests** in `tests/booking/meta-capi.test.mjs`:
  - `sha256Hex('test@example.com')` equals `'973dfe463ec85785f5f95af5ba3906eedb2d931c24e69824a89ea65dba4e813b'`.
  - `normalizePhoneForMeta('(425) 845-0045') === '14258450045'`, `('+1 425 845 0045') === '14258450045'`, `('845-0045') === null`.
  - `readCookie('a=1; _fbp=fb.1.123.456; _fbc=fb.1.9.abc', '_fbp') === 'fb.1.123.456'`; missing → `null`; `null` header → `null`.
  - `buildScheduleEvent` with full input: `event_name 'Schedule'`, `event_id 'bk_1'`, `event_time` = `Math.floor(now/1000)`, `action_source 'website'`, `event_source_url 'https://perfectionbyriri.com/book/'`, `user_data.em = [sha256Hex('a@b.co')]` for input `'  A@B.co '`, `user_data.ph = [sha256Hex('14258450045')]`, `client_ip_address`, `client_user_agent`, `fbp`, `fbc`; `custom_data { value: 50, currency: 'USD', content_ids: ['svc_x'] }` for `valueCents: 5000`.
  - Missing cookies / UA / invalid phone → those keys absent (`!('fbp' in user_data)`, etc.).
  - `capiEnabled`: true only for `{ environment: 'production', setmoreMockMode: false, paymentsMockMode: false, metaCapiToken: 't' }`; false if any one differs.
  - `sendScheduleEvent` posts once to `https://graph.facebook.com/<v>/1864195751687018/events?access_token=t` with JSON `{ data: [event] }`; adds `test_event_code` only when given.
  - Non-2xx (400) → resolves, logs `('meta_capi_failed', { booking_id, status: 400 })`; 200 → logs `('meta_capi_sent', { booking_id, status: 200 })`.
  - A fetch that never resolves is aborted: with `timeoutMs: 20` the promise resolves and logs `meta_capi_failed` with `status: 'timeout'`.
  - A throwing fetch resolves and logs `status: 'error'`.
  - No log call argument contains the email, the phone digits, or the token.

- [ ] **Step 3: Run** `node --test tests/booking/meta-capi.test.mjs` → FAIL (module missing).

- [ ] **Step 4: Implement** `meta-capi.js` (Web Crypto `crypto.subtle.digest('SHA-256', …)`, `AbortController` for the timeout) and the three config keys; add the keys to `.env.example` (empty token, the version, empty test code) and `META_GRAPH_VERSION` to the production `vars` in `wrangler.jsonc`.

- [ ] **Step 5: Run the full suite** → all PASS (including the `.env.example` test).

- [ ] **Step 6: Commit** `feat(booking): Meta Conversions API module`.

---

### Task 2: Send Schedule after a confirmed paid booking

**Files:**
- Modify: `worker/src/app.js` (`buildApp`: deps, `fetch(request, ctx)`, the `POST /api/booking/appointments` branch)
- Modify: `worker/src/index.js` only if `ctx` is not already passed (it is: `appFor(env).fetch(request, ctx)`)
- Test: `tests/booking/meta-capi-trigger.test.mjs` (new), reusing the router test setup pattern (`buildApp(MOCK_ENV, { fetch, kv, cache, rateLimiter, turnstileVerify, … })`)

**Interfaces:**
- Consumes: Task 1 `buildScheduleEvent`, `sendScheduleEvent`, `capiEnabled`.
- New `buildApp` deps (tests only): `metaCapiEnabled?: boolean` (overrides `capiEnabled(config)`), `sendMetaSchedule?: (event) => Promise<void>` (overrides the real sender).
- `fetch(request, ctx)`: `ctx.waitUntil(promise)` when `ctx?.waitUntil` is a function; otherwise the promise is left to run (`.catch(() => {})`).

- [ ] **Step 1: Failing tests** in `tests/booking/meta-capi-trigger.test.mjs`:
  - `'confirmed captured booking hands one Schedule to waitUntil'`: with `metaCapiEnabled: true`, a recording `sendMetaSchedule`, and `ctx = { waitUntil: (p) => pending.push(p) }`, a successful POST returns 201; `pending.length === 1`; after `await Promise.all(pending)` the sender got one event with `event_id === result.booking.id`, `custom_data.content_ids === [body.service_id]`, `custom_data.value === 50`, and `user_data.em`/`ph` present.
  - `'the 201 is returned before the sender resolves'`: a sender that never resolves still yields the 201 response.
  - `'disabled CAPI sends nothing'`: `metaCapiEnabled: false` → sender never called, `pending.length === 0`.
  - `'pending_capture and failed bookings send nothing'`: `PAYMENTS_MOCK_SCENARIO=complete_fails` (deposit `pending_capture`) and `decline` (no booking) → sender not called.
  - `'a throwing sender does not change the response'`: sender throws synchronously → still 201.
  - `'replaying the same idempotency key does not crash'`: two identical POSTs → both 201.
  - `'request IP, User-Agent and _fbp cookie reach the event'`: POST with `CF-Connecting-IP`, `User-Agent`, `Cookie: _fbp=fb.1.1.2` → event has them.

- [ ] **Step 2: Run** → FAIL.

- [ ] **Step 3: Implement.** Thread `ctx` from `fetch(request, ctx)` into `handleApi`. After `appointments.create` returns, if `status === 201`, the conversion rule holds, and the CAPI switch is on, build the event from `body.customer.email`, `body.customer.phone`, `body.service_id`, `result.booking.id`, `result.deposit.total_cents`, the request's `CF-Connecting-IP`, `User-Agent`, `Cookie`, and `now()`; hand `send(event)` to `waitUntil`. Wrap building and scheduling in `try/catch`; log `meta_capi_failed` with `status: 'error'` on a throw.

- [ ] **Step 4: Run the full suite** → all PASS.

- [ ] **Step 5: Commit** `feat(booking): send Meta Schedule server-side after a paid booking`.

---

### Task 3: Browser funnel events

**Files:**
- Modify: `New Perfection/js/booking/ad-tags.js`, `New Perfection/js/booking/main.js` (next to `trackFunnel('booking_view_service' …)` at the service-select and deep-link sites, and `trackFunnel('booking_begin_checkout' …)` in `renderStep4`), `New Perfection/js/analytics.js` (`phone_click` branch)
- Test: `tests/booking/ad-tags.test.mjs` (extend), `tests/booking/ad-site-tags.test.mjs` (extend)

**Interfaces:**
- Produces (`ad-tags.js`): `export function sendMetaFunnel(name: 'ViewContent'|'InitiateCheckout', params: { service_id: string, value_cents?: number, key: string }, fbq?: Function, seen?: Set<string>): boolean` — sends at most once per `name + ':' + key` within `seen` (module-level default `Set`); `ViewContent` → `{ content_ids: [service_id] }`; `InitiateCheckout` → `{ value: value_cents / 100, currency: 'USD', content_ids: [service_id] }`; returns whether it sent; never throws.
- `main.js` keys: `ViewContent` key = `service_id`; `InitiateCheckout` key = the current idempotency key.

- [ ] **Step 1: Failing tests** in `ad-tags.test.mjs`:
  - `ViewContent` sends `['track', 'ViewContent', { content_ids: ['svc_a'] }]` once for two calls with the same key; a second service sends again.
  - `InitiateCheckout` with `value_cents: 5000` sends `{ value: 50, currency: 'USD', content_ids: ['svc_a'] }` once per key; a new key sends again.
  - Missing `fbq` → returns `false`, no throw; throwing `fbq` → returns `false`, no throw.
  - Params never contain an email or phone (only the keys listed above).
  In `ad-site-tags.test.mjs`:
  - `analytics.js` run in the `vm` harness with a `tel:` click calls `fbq('track', 'Contact')` once and still calls `gtag('event', 'phone_click', …)`; a non-tel click calls no `fbq`.
  - `main.js` source calls `sendMetaFunnel('ViewContent'` next to each `trackFunnel('booking_view_service'` and `sendMetaFunnel('InitiateCheckout'` next to `trackFunnel('booking_begin_checkout'`.

- [ ] **Step 2: Run** → FAIL.

- [ ] **Step 3: Implement** `sendMetaFunnel`, the `main.js` calls (pass `window.fbq` when it is a function; `value_cents` from the service's `deposit.total_cents`), and `Contact` in `analytics.js` (guarded `typeof window.fbq === 'function'`, own `try/catch`).

- [ ] **Step 4: Run the full suite** → all PASS.

- [ ] **Step 5: Commit** `feat(booking): Meta ViewContent, InitiateCheckout and Contact`.

---

### Task 4: Privacy text

**Files:**
- Modify: the `privacy:` string in `New Perfection/js/{main,faq,contact,service-page}.js`
- Test: `tests/booking/policy-text.test.mjs`

- [ ] **Step 1: Failing test** `'privacy says hashed contact data goes to Google and Meta, and the pixel measures booking steps'`: `privacy.main` matches `/sent to Google and Meta in hashed form/` and `/visits, booking steps and completed bookings/`.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Edit** the Advertising paragraph in all four files to: "Google Ads conversion tracking and the Meta Pixel measure visits, booking steps and completed bookings for our advertising; when you book, your email address and phone number are sent to Google and Meta in hashed form to match the booking to an ad."
- [ ] **Step 4: Run the full suite** → all PASS.
- [ ] **Step 5: Commit** `docs(site): privacy text for Meta booking steps and hashed contact data`.

---

### Task 5: Browser check, CI, handoff

**Files:**
- Modify: `tests/booking/helpers/ad-tags-browser-check.mjs`

- [ ] **Step 1: Extend the check:** after the existing assertions, expect exactly one `['track','ViewContent',{content_ids:[SERVICE]}]`, exactly one `InitiateCheckout` with `value: 50`, and that `fbq` calls contain no email or phone. (CAPI does not run in mock mode by design; it is covered by Task 1–2 unit tests.)
- [ ] **Step 2: Run** it per its header (`.dev.vars` from `.env.example`, `wrangler dev`, mapped hostname) → every line `ok`, exit 0. Delete `.dev.vars` afterwards.
- [ ] **Step 3: Full suite and syntax check** → 0 fail, no syntax errors.
- [ ] **Step 4: Push, run `site-ci.yml` on the branch, record the run ID.**
- [ ] **Step 5: Report** in the four PR-template sections. Not verified until after deploy: CAPI acceptance by Meta (Test events with `META_TEST_EVENT_CODE`, then remove it), `Schedule` showing "Browser • Server" in Overview. After the owner merges, prepare the `project-context` update.

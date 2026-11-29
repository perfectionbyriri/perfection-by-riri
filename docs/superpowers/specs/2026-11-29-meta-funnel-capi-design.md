# Meta funnel events and Conversions API — design

Date: 2026-11-29. Status: approved by the owner in chat.

## Intent

Meta ads optimize on `Schedule` (paid booking). The studio has few bookings per week, so Meta also needs earlier funnel signals, and it loses browser events to ad blockers, Firefox and Safari. Add three pixel events and a server-side `Schedule` through the Conversions API (CAPI).

## Goals

- Pixel `1864195751687018` (browser), no customer data:
  - `ViewContent` when a service is selected in `/book/` (where GA4 `booking_view_service` fires): `{ content_ids: [service_id] }`, once per service per page view.
  - `InitiateCheckout` when the payment step renders (where GA4 `booking_begin_checkout` fires): `{ value, currency: 'USD', content_ids: [service_id] }`, once per idempotency key (one payment attempt).
  - `Contact` on a `tel:` click on any page (where GA4 `phone_click` fires), no parameters.
- CAPI (server): `Schedule` for every confirmed paid booking, same `event_id` as the pixel (booking id) so Meta deduplicates.
- Privacy text names hashed email and phone going to Google and Meta, and Meta Pixel measuring booking steps.

## Non-goals

- Server-side `PageView`/`ViewContent`/`InitiateCheckout`; first name / last name to Meta; retries; bookings confirmed later by the reconcile cron; any change to the "Conversions API with Meta" connection in Events Manager; Meta advanced matching in the browser.

## Anti-goals

- A Meta failure or timeout that delays or breaks the booking response.
- Contact data in logs, KV, `dataLayer`, or pixel events.
- Events from preview, mock mode or local dev reaching the live dataset.
- Double counting a booking.

## Approaches

| | Approach | Trade-off |
|---|---|---|
| **A (picked)** | Pixel events in the booking JS; CAPI from the Worker after the `201` via `ctx.waitUntil` | Server knows the payment outcome first-hand; no client change needed for CAPI; one more outbound call per booking. |
| B | Meta's own "Conversions API with Meta" connection only (already on) | No code, but its server coverage for blocked browsers is unverified, and it carries no hashed email/phone. |
| C | Client posts a beacon to a Worker endpoint that forwards to Meta | Lost to the same blockers as the pixel; a public endpoint to abuse. |

## Design (decided)

1. **Pixel events.** In `New Perfection/js/booking/`, the code that calls `trackFunnel('booking_view_service' …)` and `trackFunnel('booking_begin_checkout' …)` also calls the Meta event through `window.fbq` when it is a function, each in its own `try/catch`. `analytics.js` sends `fbq('track', 'Contact')` next to `phone_click`. `fbq` exists only on `perfectionbyriri.com` (the existing gate in `meta-pixel.js`).
2. **CAPI module** `worker/src/meta-capi.js`: `buildScheduleEvent(...)` (pure) and `sendScheduleEvent(...)` (fetch). POST `https://graph.facebook.com/<META_GRAPH_VERSION>/1864195751687018/events`; body `{ data: [event], access_token, test_event_code? }` (token from secret `META_CAPI_TOKEN`, in the body, never the URL, so it cannot reach Workers logs or traces).
   - `event_name: 'Schedule'`, `event_time` (unix seconds), `event_id` = booking id, `action_source: 'website'`, `event_source_url: 'https://perfectionbyriri.com/book/'`.
   - `user_data`: `em: [sha256(trim+lowercase email)]`, `ph: [sha256(digits, US numbers as 1XXXXXXXXXX)]`, `client_ip_address` (`CF-Connecting-IP`), `client_user_agent`, `fbp`/`fbc` from the request's `_fbp`/`_fbc` cookies when present. Invalid email/phone fields are omitted.
   - `custom_data`: `{ value, currency: 'USD', content_ids: [service_id] }`.
3. **Trigger.** In `worker/src/app.js`, after `appointments.create` returns `201` and the body meets the pixel's conversion rule (`booking.status === 'CONFIRMED'` and `deposit.status` in `captured`, `none`), call `ctx.waitUntil(sendScheduleEvent(...))`. The response is not delayed.
4. **Gates.** Send only when `ENVIRONMENT=production`, both mock flags are false, and `META_CAPI_TOKEN` is set. Optional var `META_TEST_EVENT_CODE` adds `test_event_code` (owner removes it after the check).
5. **Failure handling.** One attempt, 3 s timeout (AbortController). Log `meta_capi_sent` / `meta_capi_failed` with booking id and HTTP status only. Never throw into the request.
6. **Config.** `META_GRAPH_VERSION` var (current stable version, checked at implementation), `META_PIXEL_ID` fixed in code. `.env.example` lists the new keys (an existing test asserts every key `loadConfig` reads is there).
7. **Privacy** (4 copies, test-enforced): the Advertising paragraph names booking steps, phone taps, hashed email and phone to Google and Meta, and the IP address, browser details and Meta cookie identifiers sent to Meta (final review, 2026-11-29).

## Verification

- Unit tests: hashing and normalization (Meta's spec), event body, gates (preview/mock/no token → no fetch), timeout and non-2xx swallowed, no contact data in logs, trigger only for confirmed paid bookings, pixel events once and without contact data, `Contact` on tel click.
- Browser check (mock mode): `ViewContent`, `InitiateCheckout`, `Schedule` once each; no CSP violations.
- CI on the branch. After deploy: Events Manager → Test events with `META_TEST_EVENT_CODE`, then remove it; Overview shows `Schedule` from Browser and Server after the first real booking.

## Left to the builder

Helper names and module layout; how the fetch is injected for tests.

# Meta click id cookie and name/country in CAPI — design

Date: 2026-12-08. Owner request: improve Meta Event Match Quality for `Schedule`
before the first Meta ad campaign (Events Manager, 2026-12-08: EMQ 7.4/10;
Click ID (fbc) and name/location shown as missing).

## Problem

1. The pixel stores the ad click id in `_fbc` with `document.cookie`. Safari caps
   script-written cookies at 7 days (ITP), so a booking made more than a week
   after the ad click reaches Meta without `fbc`.
2. The server-side `Schedule` sends email, phone, IP, user agent and `fbp`, but
   not the first and last name the booking form already requires.

## Design

- `New Perfection/js/meta-pixel.js`: on the live host only, when the URL has
  `fbclid=[A-Za-z0-9_-]{1,500}`, POST `{ fbclid }` to `/api/meta/click`
  (`credentials: 'same-origin'`, `keepalive`). Failures are ignored.
- `POST /api/meta/click` (worker): allowed `Origin` only, GET rate limiter,
  JSON body, `fbclid` validated with the same pattern. Answers `204` with
  `Set-Cookie: pbr_fbc=fb.1.<ms>.<fbclid>; Max-Age=7776000; Path=/; Secure; HttpOnly; SameSite=Lax`
  and `Cache-Control: no-store`. The same click keeps its first creation time.
  Nothing is stored or logged. A separate cookie name, so the pixel never
  rewrites it with `document.cookie` (which would bring back the 7-day cap).
- `worker/src/meta-capi.js`: `fbc` = `_fbc` (pixel), else `pbr_fbc` (server).
  New `user_data`: `fn`, `ln` (lowercase letters only, SHA-256) and
  `country` = SHA-256(`us`), sent only with a valid US phone, the only phone
  the booking form accepts.
- Privacy (4 copies, test-enforced): Meta also receives the hashed name and
  country; the Meta ad click identifier is kept in a cookie for up to 90 days.

## Not changed

Gender, date of birth, city, state, ZIP (not collected; Meta infers location
from IP), `external_id`, Google enhanced conversions, run_worker_first.

# Contact details block redesign (variant D) — design

Date: 2026-11-30 (America/Los_Angeles). Status: approved by the owner in chat.

## Intent

The "Contact & Location" block on `/contact/` reads like a plain table and does not use the site's visual language. The owner wants the block redesigned to match the site, **without photographs**. From three photo-free mockups, the owner chose **variant D: the address as the headline**. The owner also asked that the headline itself be tappable and open a driving route in Google Maps or Apple Maps.

## Goals

- Replace the current two-column hairline table with variant D:
  - a small kicker, "Studio details · Find the studio";
  - the street address set as a large display headline, with an italic second line: "18205 Alderwood Mall Pkwy A," / "*Suite 918, Lynnwood.*";
  - a "Get directions" action with the site's circular arrow;
  - one hairline row of three cells: Call or text (phone), Instagram, and Hours;
  - in the Hours cell, a seven-day strip (Mon–Sun, "10–5" and "Closed");
  - a note below the row: "Appointments in English, Russian or Ukrainian · Lynnwood, WA 98037".
- Make both the address headline and "Get directions" open a **route** to the studio, chosen by device (owner picked option 2):
  - **Apple devices** (iPhone, iPad, Mac): `https://maps.apple.com/?daddr=<address>&dirflg=d`.
  - **Everything else**: `https://www.google.com/maps/dir/?api=1&destination=<address>`.
  - **Without JavaScript**: the HTML `href` is the Google directions URL.
- Show today's state in Los Angeles time:
  - the current weekday is underlined in gold;
  - an "Open today" or "Closed today" label is shown;
  - without JavaScript, the strip shows only the hours, with no highlight and no label.
- Keep the "Contact & Location" `h2` in the markup for screen readers and SEO, visually hidden. The visible address is a link inside the section, not the heading.

## Non-goals

- No photographs, no embedded map or iframe, and no third-party map scripts.
- No changes to the hero, the dark "Ready to book?" band, the footer, or the other pages. The footer and other pages keep their existing `maps.app.goo.gl` place link.
- No new or changed business facts. The address, phone, Instagram handle and hours stay exactly as they are on the page today.

## Anti-goals

- **Breaking directions tracking.** `js/analytics.js` fires GA4 `directions_click` only for the `maps.app.goo.gl` link. The new links must still fire `directions_click`.
- Any horizontal overflow, or the address wrapping into an unreadable block on phones.
- Showing the wrong open or closed state, for example by using the visitor's own time zone.

## Constraints

- Static site; no build step. Change only `New Perfection/contact/index.html`, `New Perfection/css/contact.css`, `New Perfection/js/contact.js` and `New Perfection/js/analytics.js`.
- Reuse the site tokens (`--serif`, `--sans`, `--ink`, `--muted`, `--line`, `--gold`, `--card`) and the circular-arrow pattern from Home and the lash pages (46px circle; gold fill on hover).
- Respect `prefers-reduced-motion`.
- Keep the existing page-entry reveal by updating the selectors passed to `PerfectionPageEntry.init`.
- The hours are Mon–Sat 10:00 AM–5:00 PM and Sunday closed, as on the current page and in the footer. The strip shows "10–5", and the full times remain available to assistive tech through an accessible label.

## Approaches considered

1. **A — index rows with a photo (later without the photo).** This is the Home "Choose the detail" pattern. Not chosen.
2. **C — three light cards (Call, Visit, Hours).** Not chosen.
3. **D — the address as the headline, then a three-cell row with a weekday strip.** **Chosen by the owner.**

Approaches for the maps link:

1. Google Maps directions for everyone.
2. **Detect the device: Apple Maps on Apple devices, Google Maps elsewhere, Google as the no-JS fallback.** **Chosen by the owner.**
3. A small chooser menu (Google or Apple) on tap.

## Decided details

- The links open in a new tab (`target="_blank" rel="noopener noreferrer"`), like the current maps link.
- The new direction links carry `data-directions`. `analytics.js` treats `data-directions` links as `directions_click`, in addition to the existing `maps.app.goo.gl` match.

## Left to the builder (builder's calls)

- Exact Apple device detection. Use iPhone, iPad or iPod in the user agent, plus a Mac that reports touch points, plus `navigator.platform` beginning with "Mac".
- Exact spacing and breakpoints. Match the mockup: desktop at 1280px; at 900px and below, a single column.
- The accessible names of the links, for example "Get directions to Perfection by Riri in Maps".

## Revision — 2026-11-30: Google first, chooser on iPhone/iPad

The owner changed the maps behaviour after variant D shipped (PR #40):

- **Address headline** → the salon's **Google Maps profile**, `https://maps.app.goo.gl/2zzJp92GvUAGifaV8`. This short link resolves to the "Perfection BY RIRI" place, `ftid=0x549005d2bcfa0061:0xcd545224d795e0d4`.
- **"Get directions"** → a **Google route**: `https://www.google.com/maps/dir/?api=1&destination=Perfection by Riri, <address>`.
- Both are the HTML `href`s, so they work for no-JS, desktop (including Mac) and Android.
- **iPhone / iPad** (iPadOS reporting `MacIntel` with touch points included): the owner asked for "Google Maps if installed, otherwise Apple Maps". A website cannot detect installed apps on iOS, and the `comgooglemaps://` fallback trick shows a Safari error. The owner therefore chose a **chooser**: a bottom sheet with **Google Maps** (first, filled) and **Apple Maps**, then Cancel.
  - Apple place: `https://maps.apple.com/?q=Perfection by Riri&address=<address>`.
  - Apple route: `https://maps.apple.com/?daddr=<address>&dirflg=d`.
- **Analytics:** the tap that only opens the chooser carries `aria-haspopup="dialog"` and is not counted. The option the visitor picks fires `directions_click` once.

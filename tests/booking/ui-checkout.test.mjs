import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  SQUARE_SDK_URLS, TURNSTILE_URL, buildAppointmentBody, createSubmitGuard, ensureIdempotencyKey,
  CARD_STYLE, TURNSTILE_THEME, WALLET_RESUME_TTL_MS, buildPaymentRequest, heroPhotoFor, mapError, payGate, payLabel,
  readWalletToken, renderReview, restoreAttempt, snapshotAttempt, squareSdkUrl
} from '../../New Perfection/js/booking/checkout.js';

const DEPOSIT = { required: true, deposit_cents: 5000, fee_cents: 0, total_cents: 5000, fee_basis_points: 0 };
const NO_DEPOSIT = { required: false, deposit_cents: 0, fee_cents: 0, total_cents: 0, fee_basis_points: 0 };
const lashLift = { service_id: 'svc_lash_lift', name: 'Lash lift', duration_minutes: 60, price_cents: 9500, deposit: DEPOSIT };
const shaping = { service_id: 'svc_eyebrow_shaping', name: 'Eyebrow shaping', duration_minutes: 30, price_cents: 4500, deposit: NO_DEPOSIT };
const details = {
  first_name: ' Anna ', last_name: 'Smith', email: ' Anna@Example.com ', phone: '(425) 845 0045', notes: '  First visit ', policy_accepted: true
};
const UUID = '6f1c2a4e-8b0d-4c3e-9f1a-2b3c4d5e6f70';

function attempt(service = lashLift) {
  return { idempotencyKey: UUID, service, startAt: '2026-11-27T13:00:00-08:00', details };
}

test('buildAppointmentBody sends the D§14 request with trimmed details and a digits-only phone', () => {
  const body = buildAppointmentBody(attempt(), { turnstile: 'ts-token', payment: { source_id: 'cnon:abc', verification_token: 'verf:xyz' } });
  assert.deepEqual(body, {
    idempotency_key: UUID,
    service_id: 'svc_lash_lift',
    start_at: '2026-11-27T13:00:00-08:00',
    customer: { first_name: 'Anna', last_name: 'Smith', email: 'Anna@Example.com', phone: '4258450045' },
    notes: 'First visit',
    policy_accepted: true,
    faq_acknowledged: false,
    turnstile_token: 'ts-token',
    payment: { source_id: 'cnon:abc', verification_token: 'verf:xyz' }
  });
});

test('buildAppointmentBody never includes an amount, even when the state carries one', () => {
  const tampered = { ...attempt(), amount_cents: 1, total_cents: 1 };
  const body = buildAppointmentBody(tampered, { turnstile: 't', payment: { source_id: 'cnon:abc' } });
  assert.doesNotMatch(JSON.stringify(body), /amount|total|cents|price|fee/);
});

test('buildAppointmentBody omits payment for a no-deposit service', () => {
  const body = buildAppointmentBody(attempt(shaping), { turnstile: 't', payment: { source_id: 'cnon:ignored' } });
  assert.equal('payment' in body, false);
  assert.equal(body.service_id, 'svc_eyebrow_shaping');
});

test('one idempotency key survives every resubmit of the same attempt', () => {
  let calls = 0;
  const uuid = () => { calls += 1; return calls === 1 ? UUID : 'second-uuid'; };
  const key = ensureIdempotencyKey(null, uuid);
  assert.equal(key, UUID);
  assert.equal(ensureIdempotencyKey(key, uuid), UUID);
  const first = buildAppointmentBody({ ...attempt(), idempotencyKey: key }, { turnstile: 'a' });
  const second = buildAppointmentBody({ ...attempt(), idempotencyKey: key }, { turnstile: 'b' });
  assert.equal(first.idempotency_key, second.idempotency_key);
  assert.equal(calls, 1);
});

test('SLOT_TAKEN returns to step 2 with the D§7 banner, refreshed times and the form kept', () => {
  const refreshed = { week_start: '2026-11-23', days: [] };
  const mapped = mapError({ error: { code: 'SLOT_TAKEN', message: 'x' }, refreshed_week: refreshed });
  assert.equal(mapped.step, 2);
  assert.equal(mapped.message, 'That time was just booked by someone else. Please choose another time — your details are saved.');
  assert.equal(mapped.focus, 'banner');
  assert.equal(mapped.keepDetails, true);
  assert.equal(mapped.refreshedWeek, refreshed);
  assert.equal(mapped.newKey, true);
});

test('UPSTREAM_BUSY shows the busy copy with the phone and a Try again action', () => {
  const mapped = mapError({ error: { code: 'UPSTREAM_BUSY', retry_after_seconds: 30 } });
  assert.equal(mapped.step, 4);
  assert.equal(mapped.message, 'Our booking calendar is busy right now. Please try again in a minute, or call (425) 845 0045.');
  assert.equal(mapped.retry, true);
  assert.equal(mapped.focus, 'banner');
});

test('PAYMENT_DECLINED is an inline card error and the next card gets a new attempt key', () => {
  const mapped = mapError({ error: { code: 'PAYMENT_DECLINED', decline_reason: 'CARD_DECLINED' } });
  assert.equal(mapped.step, 4);
  assert.equal(mapped.focus, 'card');
  assert.equal(mapped.inline, true);
  assert.equal(mapped.message, 'Your payment was declined. Please try another card or payment method.');
  assert.equal(mapped.newKey, true);
});

test('BOOKING_PENDING_CONFIRMATION locks the form with no retry', () => {
  const mapped = mapError({ error: { code: 'BOOKING_PENDING_CONFIRMATION' } });
  assert.equal(mapped.message, "We couldn't confirm your booking yet. You have not been charged. The studio will confirm with you shortly, or call (425) 845 0045.");
  assert.equal(mapped.retry, false);
  assert.equal(mapped.locked, true);
  assert.equal(mapped.newKey, false);
});

test('a network failure or IN_PROGRESS keeps the same key, so a retry cannot double-book', () => {
  assert.equal(mapError({ error: { code: 'NETWORK' } }).newKey, false);
  assert.equal(mapError({ error: { code: 'IN_PROGRESS' } }).newKey, false);
  assert.equal(mapError({ error: { code: 'NETWORK' } }).retry, true);
});

test('a failure after authorization says the buyer was not charged', () => {
  const mapped = mapError({ error: { code: 'UPSTREAM_UNAVAILABLE' } });
  assert.equal(mapped.message, "We couldn't complete your booking and you were not charged. Please try again or call (425) 845 0045.");
  assert.equal(mapped.step, 4);
});

test('VALIDATION_FAILED on customer fields goes back to step 3 with field errors', () => {
  const mapped = mapError({ error: { code: 'VALIDATION_FAILED', fields: { 'customer.email': 'Please enter a valid email address.' } } });
  assert.equal(mapped.step, 3);
  assert.deepEqual(mapped.fieldErrors, { email: 'Please enter a valid email address.' });
});

test('an unknown or missing error body falls back to safe copy without echoing it', () => {
  const mapped = mapError({ error: { code: 'WHATEVER', message: '<script>' } });
  assert.equal(mapped.step, 4);
  assert.doesNotMatch(mapped.message, /script/);
  assert.equal(mapError(undefined).step, 4);
});

test('the button label comes from total_cents, or reads BOOK APPOINTMENT with no deposit', () => {
  assert.equal(payLabel(DEPOSIT), 'PAY $50.00 & BOOK');
  assert.equal(payLabel({ ...DEPOSIT, fee_cents: 150, total_cents: 5150 }), 'PAY $51.50 & BOOK');
  assert.equal(payLabel(NO_DEPOSIT), 'BOOK APPOINTMENT');
});

test('a no-deposit service hides the card block and labels the button BOOK APPOINTMENT', () => {
  const html = renderReview({ service: shaping, details, timeLabel: 'Thursday, November 27 · 1:00 PM' });
  assert.doesNotMatch(html, /id="bk-card"/);
  assert.doesNotMatch(html, /Payment secured by Square/);
  assert.match(html, /<button type="submit" class="button button-gold bk-pay"[^>]*>BOOK APPOINTMENT<\/button>/);
  assert.match(html, /id="bk-turnstile"/);
});

test('the review shows the server quote, the card field and no fee line at 0%', () => {
  const html = renderReview({ service: lashLift, details, timeLabel: 'Thursday, November 27 · 1:00 PM' });
  assert.match(html, /Lash lift · 1 hr/);
  assert.match(html, /Thursday, November&nbsp;27<\/p><span class="bk-cinema-sub">1:00 PM Pacific Time<\/span>/);
  assert.match(html, /Anna Smith<\/p><span class="bk-cinema-sub bk-cinema-sub--contact">Anna@Example\.com<br>\(425\) 845 0045<\/span>/);
  assert.match(html, /Due today[\s\S]*\$50\.00/);
  assert.match(html, /<div class="bk-card-field" id="bk-card"><\/div>/);
  assert.match(html, />PAY \$50\.00 &amp; BOOK</);
  assert.match(html, /Payment secured by Square\./);
  assert.doesNotMatch(html, /Card processing fee/);
  const withFee = renderReview({ service: { ...lashLift, deposit: { ...DEPOSIT, fee_cents: 150, total_cents: 5150, fee_basis_points: 300 } }, details, timeLabel: 'x' });
  assert.match(withFee, /Card processing fee \(3%\)[\s\S]*\$1\.50/);
});

test('Variant C: renderReview starts with the 4-column strip (the page hero carries the photo) and ends with the shared action bar', () => {
  const html = renderReview({ service: shaping, details, timeLabel: 'Tuesday, December 15 · 4:30 PM' });
  assert.doesNotMatch(html, /bk-cinema-hero|bk-cinema-photo|Your appointment,/);
  assert.match(html, /^<form class="bk-form bk-cinema" id="bk-checkout" novalidate><div class="bk-cinema-grid">/);
  assert.match(html, /data-goto-step="1"/);
  assert.match(html, /data-goto-step="2"/);
  assert.match(html, /data-goto-step="3"/);
  assert.match(html, /Service price: \$45\.00/);
  assert.match(html, /\$0\.00/);
  assert.match(html, /<div class="bk-actions bk-cinema-bar"><button type="button" class="button button-outline" data-action="back">Back<\/button><p class="bk-cinema-address">18205 Alderwood Mall Pkwy A, Suite 918 &middot; Lynnwood, WA 98037<\/p><button type="submit" class="button button-gold bk-pay"/);
});

test('the submit guard ignores a second submit while the first is in flight', () => {
  const guard = createSubmitGuard();
  assert.equal(guard.tryStart(), true);
  assert.equal(guard.tryStart(), false);
  assert.equal(guard.busy, true);
  guard.finish();
  assert.equal(guard.tryStart(), true);
  guard.lock();
  guard.finish();
  assert.equal(guard.tryStart(), false, 'a locked guard never reopens');
});

test('the Square SDK URL follows checkout.square.environment', () => {
  assert.equal(squareSdkUrl('production'), 'https://web.squarecdn.com/v1/square.js');
  assert.equal(squareSdkUrl('sandbox'), 'https://sandbox.web.squarecdn.com/v1/square.js');
  assert.equal(squareSdkUrl('anything-else'), SQUARE_SDK_URLS.production);
  assert.equal(TURNSTILE_URL, 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit');
});

test('heroPhotoFor picks the editorial hero photo that matches the service group', () => {
  const cases = [
    ['brows', '/images/hero/brow-hero.webp', 'Close-up of laminated and shaped brows'],
    ['permanent-makeup', '/images/hero/pmu-hero.webp', 'Permanent makeup with ombré brows, eyeliner and lip blush'],
    ['lash-lift', '/images/hero/hero-lashlift.webp', 'Close-up of naturally lifted lashes'],
    ['lash-refills', '/images/hero/hero-lash.webp', 'Close-up of a woman with softly closed eyes and long, delicate lash extensions'],
    [undefined, '/images/hero/hero-lash.webp', 'Close-up of a woman with softly closed eyes and long, delicate lash extensions']
  ];
  for (const [group, src, alt] of cases) {
    const photo = heroPhotoFor({ ...shaping, group });
    assert.equal(photo.src, src, `group ${group}`);
    assert.equal(photo.alt, alt, `group ${group}`);
    assert.match(photo.focal, /^\d+% \d+%$/);
  }
});

test('buildAppointmentBody sends faq_acknowledged', () => {
  const body = buildAppointmentBody({ idempotencyKey: 'k', startAt: '2026-11-23T13:00:00-08:00', details, service: lashLift, faqAcknowledged: true });
  assert.equal(body.faq_acknowledged, true);
  assert.equal(buildAppointmentBody({ idempotencyKey: 'k', startAt: 'x', details, service: lashLift }).faq_acknowledged, false);
});

test('a faq_acknowledged field error sends the client back to step 1', () => {
  const mapped = mapError({ error: { code: 'VALIDATION_FAILED', fields: { faq_acknowledged: 'Please confirm you have read the FAQ.' } } });
  assert.equal(mapped.step, 1);
  assert.match(mapped.message, /FAQ/);
});

test('the review shows the FAQ confirmation line for a flagged service only', () => {
  const flagged = { ...lashLift, notice: { key: 'lip-blushing-faq', label: 'Lip Blushing' } };
  assert.match(renderReview({ service: flagged, details, timeLabel: 'Monday, November 23 · 1:00 PM' }), /Lip Blushing FAQ: confirmed/);
  const lash = { ...lashLift, notice: { key: 'lash-extensions-faq', label: 'Lash Extensions' } };
  assert.match(renderReview({ service: lash, details, timeLabel: 'Monday, November 23 · 1:00 PM' }), /Lash Extensions FAQ: confirmed/);
  assert.doesNotMatch(renderReview({ service: lashLift, details, timeLabel: 'Monday, November 23 · 1:00 PM' }), /FAQ/);
});

test('ATTEMPT_ENDED says the buyer was not charged and starts a new attempt key', () => {
  const mapped = mapError({ error: { code: 'ATTEMPT_ENDED' } });
  assert.equal(mapped.step, 4);
  assert.equal(mapped.newKey, true);
  assert.match(mapped.message, /you were not charged/);
});

test('with Turnstile, the review reserves its space and renders Pay disabled with a waiting hint', () => {
  const html = renderReview({ service: lashLift, details, timeLabel: 'Thursday, November 27 · 1:00 PM', turnstile: true });
  assert.match(html, /<div class="bk-turnstile is-reserved" id="bk-turnstile"><\/div>/);
  assert.match(html, /<p class="bk-hint" id="bk-pay-hint">Completing a quick security check…<\/p>/);
  assert.match(html, /<button type="submit" class="button button-gold bk-pay"[^>]* disabled aria-disabled="true" aria-describedby="bk-pay-hint">/);
  const plain = renderReview({ service: lashLift, details, timeLabel: 'x' });
  assert.match(plain, /<div class="bk-turnstile" id="bk-turnstile"><\/div>/);
  assert.doesNotMatch(plain, /bk-pay-hint|disabled/);
});

test('payGate keeps Pay disabled until Turnstile has a token, and while busy or locked', () => {
  assert.deepEqual(payGate({ needsTurnstile: true, turnstileToken: '' }), { disabled: true, hint: 'Completing a quick security check…' });
  assert.deepEqual(payGate({ needsTurnstile: true, turnstileToken: '', turnstileError: true }), {
    disabled: true, hint: 'The security check did not complete. Please refresh the page, or call (425) 845 0045.'
  });
  assert.deepEqual(payGate({ needsTurnstile: true, turnstileToken: 'tok' }), { disabled: false, hint: '' });
  assert.deepEqual(payGate({ needsTurnstile: false }), { disabled: false, hint: '' });
  assert.equal(payGate({ needsTurnstile: true, turnstileToken: 'tok', busy: true }).disabled, true);
  assert.equal(payGate({ needsTurnstile: false, locked: true }).disabled, true);
});

test('the card form and Turnstile follow the light page theme', () => {
  assert.equal(TURNSTILE_THEME, 'light');
  assert.equal(CARD_STYLE.input.backgroundColor, '#ffffff');
  assert.equal(CARD_STYLE.input.color, '#262620');
  for (const rule of Object.values(CARD_STYLE)) {
    for (const value of Object.values(rule)) assert.doesNotMatch(String(value), /^#(141312|f4efe8|0b0b0a)$/i);
  }
});

test('buildPaymentRequest asks the wallets for the server total in dollars, US and USD', () => {
  assert.deepEqual(buildPaymentRequest(DEPOSIT), {
    countryCode: 'US', currencyCode: 'USD', total: { amount: '50.00', label: 'Perfection by Riri deposit' }
  });
  assert.equal(buildPaymentRequest({ ...DEPOSIT, total_cents: 5150 }).total.amount, '51.50');
});

test('readWalletToken accepts only an OK token, stays quiet on a cancel and asks again otherwise', () => {
  assert.deepEqual(readWalletToken({ status: 'OK', token: 'cnon:wallet' }), { ok: true, payment: { source_id: 'cnon:wallet' } });
  assert.deepEqual(readWalletToken({ status: 'Cancel' }), { ok: false, silent: true });
  assert.deepEqual(readWalletToken({ status: 'Abort' }), { ok: false, silent: true });
  const failed = readWalletToken({ status: 'Error', errors: [{ message: 'provider text' }] });
  assert.equal(failed.ok, false);
  assert.equal(failed.message, 'The payment was not completed. Please try again or pay by card.');
  assert.equal(readWalletToken(undefined).ok, false);
  assert.equal(readWalletToken({ status: 'OK' }).ok, false);
});

test('the deposit block reserves hidden Apple Pay, Google Pay and Cash App Pay slots above the card field', () => {
  const html = renderReview({ service: lashLift, details, timeLabel: 'x' });
  assert.match(html, /<div class="bk-wallets" id="bk-wallets" hidden>/);
  assert.match(html, /<button type="button" class="bk-wallet bk-apple-pay" id="bk-apple-pay" lang="en" aria-label="Pay with Apple Pay" hidden><\/button>/);
  assert.match(html, /<div class="bk-wallet" id="bk-google-pay" hidden><\/div>/);
  assert.match(html, /<div class="bk-wallet" id="bk-cash-app-pay" hidden><\/div>/);
  assert.match(html, /or pay with card/);
  assert.ok(html.indexOf('id="bk-wallets"') < html.indexOf('id="bk-card"'));
  assert.match(html, /Deposit &middot; \$50\.00<\/h3>/);
  const free = renderReview({ service: shaping, details, timeLabel: 'x' });
  assert.doesNotMatch(free, /bk-wallets|bk-apple-pay|bk-google-pay|bk-cash-app-pay/);
});

const CATALOG = { groups: [{ key: 'lash-lift', services: [lashLift] }] };
const WEEK = { week_start: '2026-11-23', days: [{ date: '2026-11-27', weekday: 'Thursday', slots: [] }] };
const ATTEMPT_STATE = {
  serviceId: 'svc_lash_lift', startAt: '2026-11-27T13:00:00-08:00', startLabel: '1:00 PM', week: WEEK,
  details: { first_name: 'Anna', last_name: 'Smith', email: 'anna@example.com', phone: '4258450045', notes: '', policy_accepted: true },
  faqAcknowledged: false, idempotencyKey: UUID
};

test('an attempt saved before the Cash App redirect comes back on the same step-4 choice', () => {
  const now = 1_800_000_000_000;
  const raw = snapshotAttempt(ATTEMPT_STATE, now);
  assert.deepEqual(restoreAttempt(raw, CATALOG, now + 60_000), {
    serviceId: 'svc_lash_lift', startAt: '2026-11-27T13:00:00-08:00', startLabel: '1:00 PM',
    week: WEEK, weekStart: '2026-11-23', selectedDate: '2026-11-27',
    details: ATTEMPT_STATE.details, faqAcknowledged: false, idempotencyKey: UUID
  });
});

test('a stale, foreign, malformed or incomplete saved attempt is ignored', () => {
  const now = 1_800_000_000_000;
  const raw = snapshotAttempt(ATTEMPT_STATE, now);
  assert.equal(restoreAttempt(raw, CATALOG, now + WALLET_RESUME_TTL_MS + 1), null);
  assert.equal(restoreAttempt(raw, CATALOG, now - 1), null);
  assert.equal(restoreAttempt(raw, { groups: [] }, now), null);
  assert.equal(restoreAttempt('{not json', CATALOG, now), null);
  assert.equal(restoreAttempt(null, CATALOG, now), null);
  assert.equal(restoreAttempt(snapshotAttempt({ ...ATTEMPT_STATE, startAt: null }, now), CATALOG, now), null);
  assert.equal(restoreAttempt(snapshotAttempt({ ...ATTEMPT_STATE, details: { first_name: 'Anna' } }, now), CATALOG, now), null);
  assert.equal(restoreAttempt(snapshotAttempt({ ...ATTEMPT_STATE, idempotencyKey: null }, now), CATALOG, now), null);
});

// Audit 2026-11-24.
test('mapError: FORBIDDEN_ORIGIN asks for a refresh without Try again; ATTEMPT_ENDED says the buyer was not charged', () => {
  const forbidden = mapError({ error: { code: 'FORBIDDEN_ORIGIN' } });
  assert.equal(forbidden.retry, false);
  assert.match(forbidden.message, /refresh the page/);
  const ended = mapError({ error: { code: 'ATTEMPT_ENDED' } });
  assert.equal(ended.retry, true);
  assert.equal(ended.newKey, true);
  assert.match(ended.message, /you were not charged/);
});

test('mapError: SERVER_ERROR keeps the idempotency key, as the booking outcome is unknown', () => {
  const mapped = mapError({ error: { code: 'SERVER_ERROR' } });
  assert.equal(mapped.newKey, false);
  assert.equal(mapped.retry, true);
  assert.doesNotMatch(mapped.message, /connection/);
});

test('the card error can take focus when Square cannot', () => {
  const html = renderReview({ service: lashLift, details, timeLabel: 'Thursday, November 27 · 1:00 PM' });
  assert.match(html, /<p class="bk-field-error" id="bk-card-error" role="alert" tabindex="-1" hidden><\/p>/);
});

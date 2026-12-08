// Meta Conversions API: server-side Schedule for a confirmed paid booking
// (docs/superpowers/specs/2026-11-29-meta-funnel-capi-design.md).
//
// The pixel sends the same Schedule from the browser with eventID = booking
// id; Meta deduplicates on event_name + event_id. Email and phone leave only
// as SHA-256 hashes. A Meta failure never reaches the booking response: one
// attempt, a short timeout, and logs carry the booking id and status only.
//
// First and last name leave only as SHA-256 hashes too, and country ('us') only
// with a valid US phone, the only kind the booking form accepts. fbc comes from
// the pixel's _fbc cookie or, when Safari has erased that script-written cookie,
// from the server-set pbr_fbc cookie (docs/superpowers/specs/2026-12-08-meta-click-id-design.md).

export const META_PIXEL_ID = '1864195751687018';
const EVENT_SOURCE_URL = 'https://perfectionbyriri.com/book/';
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const CLICK_COOKIE = 'pbr_fbc';
export const CLICK_COOKIE_MAX_AGE = 90 * 24 * 60 * 60;
export const FBCLID_PATTERN = /^[A-Za-z0-9_-]{1,500}$/;
const FBC_PATTERN = /^fb\.1\.\d{10,16}\.([A-Za-z0-9_-]{1,500})$/;

export async function sha256Hex(text) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

export function normalizePhoneForMeta(phone) {
  const digits = String(phone ?? '').replace(/\D/g, '');
  if (digits.length === 10) return `1${digits}`;
  if (digits.length === 11 && digits.startsWith('1')) return digits;
  return null;
}

// Meta: lowercase letters only, no punctuation; accented letters kept as UTF-8.
export function normalizeNameForMeta(name) {
  const letters = String(name ?? '').normalize('NFC').toLowerCase().replace(/[^\p{L}\p{M}]/gu, '');
  return letters || null;
}

// fb.1.<creation time in ms>.<fbclid>, the format Meta uses for _fbc. The same
// click keeps its first creation time; a new click starts a new one.
export function clickCookieValue({ fbclid, existing, now }) {
  const match = FBC_PATTERN.exec(String(existing ?? ''));
  if (match && match[1] === fbclid) return existing;
  return `fb.1.${now.getTime()}.${fbclid}`;
}

export function clickCookieHeader(value) {
  return `${CLICK_COOKIE}=${value}; Max-Age=${CLICK_COOKIE_MAX_AGE}; Path=/; Secure; HttpOnly; SameSite=Lax`;
}

export function readCookie(header, name) {
  if (!header) return null;
  for (const part of String(header).split(';')) {
    const index = part.indexOf('=');
    if (index > -1 && part.slice(0, index).trim() === name) return part.slice(index + 1).trim() || null;
  }
  return null;
}

export async function buildScheduleEvent({
  bookingId, serviceId, valueCents, email, phone, firstName, lastName, ip, userAgent, cookieHeader, now
}) {
  const userData = {};
  const cleanEmail = String(email ?? '').trim().toLowerCase();
  if (EMAIL_PATTERN.test(cleanEmail)) userData.em = [await sha256Hex(cleanEmail)];
  const metaPhone = normalizePhoneForMeta(phone);
  if (metaPhone) userData.ph = [await sha256Hex(metaPhone)];
  const fn = normalizeNameForMeta(firstName);
  if (fn) userData.fn = [await sha256Hex(fn)];
  const ln = normalizeNameForMeta(lastName);
  if (ln) userData.ln = [await sha256Hex(ln)];
  if (metaPhone) userData.country = [await sha256Hex('us')];
  if (ip) userData.client_ip_address = ip;
  if (userAgent) userData.client_user_agent = userAgent;
  const fbp = readCookie(cookieHeader, '_fbp');
  if (fbp) userData.fbp = fbp;
  const fbc = readCookie(cookieHeader, '_fbc') ?? readCookie(cookieHeader, CLICK_COOKIE);
  if (fbc) userData.fbc = fbc;
  return {
    event_name: 'Schedule',
    event_time: Math.floor(now.getTime() / 1000),
    event_id: String(bookingId),
    action_source: 'website',
    event_source_url: EVENT_SOURCE_URL,
    user_data: userData,
    custom_data: { value: (Number(valueCents) || 0) / 100, currency: 'USD', content_ids: [String(serviceId)] }
  };
}

export function capiEnabled(config) {
  return Boolean(config && config.environment === 'production' && !config.setmoreMockMode && !config.paymentsMockMode && config.metaCapiToken);
}

export async function sendScheduleEvent(event, { fetch, token, graphVersion, testEventCode, log = () => {}, timeoutMs = 3000 }) {
  const bookingId = event.event_id;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    // The token goes in the body, never the URL: outbound URLs can reach Workers logs and traces.
    const body = { data: [event], access_token: token };
    if (testEventCode) body.test_event_code = testEventCode;
    const url = `https://graph.facebook.com/${graphVersion}/${META_PIXEL_ID}/events`;
    const response = await fetch(url, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: controller.signal
    });
    log(response.ok ? 'meta_capi_sent' : 'meta_capi_failed', { booking_id: bookingId, status: response.status });
  } catch (error) {
    log('meta_capi_failed', { booking_id: bookingId, status: error?.name === 'AbortError' ? 'timeout' : 'error' });
  } finally {
    clearTimeout(timer);
  }
}

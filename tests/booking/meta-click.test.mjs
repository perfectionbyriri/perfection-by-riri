import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../../worker/src/app.js';
import { CLICK_COOKIE, clickCookieValue, readCookie } from '../../worker/src/meta-capi.js';
import { createClock, createMemoryCache, createMemoryKV } from './helpers/fakes.mjs';

// POST /api/meta/click keeps the Meta ad click id (fbclid) in a server-set,
// HttpOnly first-party cookie, so Safari's 7-day cap on script-written cookies
// cannot erase it before a later booking (docs/superpowers/specs/2026-12-08-meta-click-id-design.md).
const ORIGIN = 'https://perfectionbyriri.com';
const MOCK_ENV = { ENVIRONMENT: 'development', SETMORE_MOCK_MODE: 'true', PAYMENTS_MOCK_MODE: 'true', ALLOWED_ORIGINS: ORIGIN };
const NOW = '2026-12-08T20:00:00Z';
const NOW_MS = Date.parse(NOW);

function setup({ allow = true } = {}) {
  const clock = createClock(NOW);
  const limiterCalls = [];
  const app = buildApp(MOCK_ENV, {
    kv: createMemoryKV(),
    cache: createMemoryCache(clock),
    now: clock.now,
    fetch: async () => { throw new Error('no network in tests'); },
    sendEmail: async () => {},
    sleep: async () => {},
    rateLimiter: async (kind, ip) => { limiterCalls.push([kind, ip]); return allow; },
    turnstileVerify: async () => true
  });
  return { app, limiterCalls };
}

function click(body = { fbclid: 'IwAR0abc_DEF-123' }, headers = {}) {
  return new Request(`${ORIGIN}/api/meta/click`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: ORIGIN, 'CF-Connecting-IP': '203.0.113.7', ...headers },
    body: JSON.stringify(body)
  });
}

test('a valid fbclid answers 204 with a 90-day HttpOnly first-party cookie', async () => {
  const { app, limiterCalls } = setup();
  const response = await app.fetch(click());
  assert.equal(response.status, 204);
  assert.equal(response.headers.get('Cache-Control'), 'no-store');
  assert.equal(
    response.headers.get('Set-Cookie'),
    `${CLICK_COOKIE}=fb.1.${NOW_MS}.IwAR0abc_DEF-123; Max-Age=7776000; Path=/; Secure; HttpOnly; SameSite=Lax`
  );
  assert.deepEqual(limiterCalls, [['get', '203.0.113.7']]);
});

test('the same click keeps its first creation time; a new click starts a new one', async () => {
  const { app } = setup();
  const earlier = `fb.1.${NOW_MS - 86400000}.IwAR0abc_DEF-123`;
  const same = await app.fetch(click(undefined, { Cookie: `x=1; ${CLICK_COOKIE}=${earlier}` }));
  assert.equal(readCookie(same.headers.get('Set-Cookie').split(';')[0], CLICK_COOKIE), earlier);
  const other = await app.fetch(click({ fbclid: 'IwAR9new' }, { Cookie: `${CLICK_COOKIE}=${earlier}` }));
  assert.equal(readCookie(other.headers.get('Set-Cookie').split(';')[0], CLICK_COOKIE), `fb.1.${NOW_MS}.IwAR9new`);
});

test('invalid fbclid values are rejected without a cookie', async () => {
  const { app } = setup();
  for (const fbclid of ['', 'a b', 'x;y', 'x'.repeat(501), 42, null]) {
    const response = await app.fetch(click({ fbclid }));
    assert.equal(response.status, 400, String(fbclid));
    assert.equal(response.headers.get('Set-Cookie'), null);
  }
});

test('other origins, other methods and rate-limited callers get no cookie', async () => {
  const { app } = setup();
  const foreign = await app.fetch(click(undefined, { Origin: 'https://evil.example' }));
  assert.equal(foreign.status, 403);
  assert.equal(foreign.headers.get('Set-Cookie'), null);
  const getRequest = await app.fetch(new Request(`${ORIGIN}/api/meta/click?fbclid=abc`));
  assert.equal(getRequest.status, 404);
  assert.equal(getRequest.headers.get('Set-Cookie'), null);
  const limited = await setup({ allow: false }).app.fetch(click());
  assert.equal(limited.status, 429);
  assert.equal(limited.headers.get('Set-Cookie'), null);
});

test('clickCookieValue ignores a malformed stored cookie', () => {
  const now = new Date(NOW);
  assert.equal(clickCookieValue({ fbclid: 'abc', existing: 'garbage.abc', now }), `fb.1.${NOW_MS}.abc`);
  assert.equal(clickCookieValue({ fbclid: 'abc', existing: 'fb.1.1765224000000.abc', now }), 'fb.1.1765224000000.abc');
  assert.equal(clickCookieValue({ fbclid: 'abc', existing: 'fb.1.1765224000000.xabc', now }), `fb.1.${NOW_MS}.abc`);
  assert.equal(clickCookieValue({ fbclid: 'abc', existing: null, now }), `fb.1.${NOW_MS}.abc`);
});

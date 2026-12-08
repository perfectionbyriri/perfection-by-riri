import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../../worker/src/app.js';
import { createClock, createMemoryCache, createMemoryKV } from './helpers/fakes.mjs';

// The app's POST /api/booking/appointments hands the server-side Meta
// Schedule to ctx.waitUntil (docs/superpowers/specs/2026-11-29-meta-funnel-capi-design.md).
const ORIGIN = 'https://perfectionbyriri.com';
const MOCK_ENV = { ENVIRONMENT: 'development', SETMORE_MOCK_MODE: 'true', PAYMENTS_MOCK_MODE: 'true', ALLOWED_ORIGINS: ORIGIN };

const BODY = {
  idempotency_key: '6f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b',
  service_id: 'svc_lash_lift',
  start_at: '2026-11-23T13:00:00-08:00',
  customer: { first_name: 'Anna', last_name: 'Smith', email: 'anna@example.com', phone: '4258450045' },
  policy_accepted: true,
  faq_acknowledged: true,
  turnstile_token: 'turnstile-ok',
  payment: { source_id: 'cnon:card-nonce-ok' }
};

function setup({ env = MOCK_ENV, enabled = true, sender } = {}) {
  const clock = createClock('2026-11-22T20:00:00Z');
  const sent = [];
  const logs = [];
  const app = buildApp(env, {
    kv: createMemoryKV(),
    cache: createMemoryCache(clock),
    now: clock.now,
    fetch: async () => { throw new Error('no network in tests'); },
    sendEmail: async () => {},
    sleep: async () => {},
    rateLimiter: async () => true,
    turnstileVerify: async () => true,
    log: (name, fields) => logs.push([name, fields]),
    metaCapiEnabled: enabled,
    sendMetaSchedule: sender ?? (async (event) => { sent.push(event); })
  });
  return { app, sent, logs };
}

function post(body = BODY, headers = {}) {
  return new Request(`${ORIGIN}/api/booking/appointments`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: ORIGIN, 'CF-Connecting-IP': '203.0.113.7', ...headers },
    body: JSON.stringify(body)
  });
}

function context() {
  const pending = [];
  return { pending, ctx: { waitUntil: (promise) => pending.push(promise) } };
}

test('confirmed captured booking hands one Schedule to waitUntil', async () => {
  const { app, sent } = setup();
  const { pending, ctx } = context();
  const response = await app.fetch(post(), ctx);
  assert.equal(response.status, 201);
  const result = await response.json();
  assert.equal(result.deposit.status, 'captured');
  assert.equal(pending.length, 1);
  await Promise.all(pending);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].event_name, 'Schedule');
  assert.equal(sent[0].event_id, String(result.booking.id));
  assert.deepEqual(sent[0].custom_data, { value: 50, currency: 'USD', content_ids: ['svc_lash_lift'] });
  assert.equal(sent[0].user_data.em.length, 1);
  assert.equal(sent[0].user_data.ph.length, 1);
  assert.equal(sent[0].user_data.fn.length, 1);
  assert.equal(sent[0].user_data.ln.length, 1);
  assert.equal(sent[0].user_data.country.length, 1);
});

test('the server-set click cookie reaches the Schedule as fbc', async () => {
  const { app, sent } = setup();
  const { pending, ctx } = context();
  const response = await app.fetch(post(BODY, { Cookie: 'pbr_fbc=fb.1.1765224000000.IwAR0abc' }), ctx);
  assert.equal(response.status, 201);
  await Promise.all(pending);
  assert.equal(sent[0].user_data.fbc, 'fb.1.1765224000000.IwAR0abc');
});

test('the 201 is returned before the sender resolves', async () => {
  const { app } = setup({ sender: () => new Promise(() => {}) });
  const { pending, ctx } = context();
  const response = await app.fetch(post(), ctx);
  assert.equal(response.status, 201);
  assert.equal(pending.length, 1);
});

test('disabled CAPI sends nothing', async () => {
  const { app, sent } = setup({ enabled: false });
  const { pending, ctx } = context();
  const response = await app.fetch(post(), ctx);
  assert.equal(response.status, 201);
  assert.equal(pending.length, 0);
  assert.equal(sent.length, 0);
});

test('pending_capture and declined bookings send nothing', async () => {
  for (const scenario of ['complete_fails', 'decline']) {
    const { app, sent } = setup({ env: { ...MOCK_ENV, PAYMENTS_MOCK_SCENARIO: scenario } });
    const { pending, ctx } = context();
    const response = await app.fetch(post(), ctx);
    await Promise.all(pending);
    assert.equal(sent.length, 0, scenario);
    assert.notEqual(response.status, 500, scenario);
  }
});

test('a throwing sender does not change the response', async () => {
  const { app, logs } = setup({ sender: () => { throw new Error('boom'); } });
  const { pending, ctx } = context();
  const response = await app.fetch(post(), ctx);
  assert.equal(response.status, 201);
  await Promise.allSettled(pending);
  assert.ok(logs.some(([name, fields]) => name === 'meta_capi_failed' && fields.status === 'error'));
});

test('replaying the same idempotency key answers 200 and sends no second Schedule', async () => {
  const { app, sent } = setup();
  const first = context();
  const second = context();
  assert.equal((await app.fetch(post(), first.ctx)).status, 201);
  assert.equal((await app.fetch(post(), second.ctx)).status, 200);
  await Promise.all([...first.pending, ...second.pending]);
  assert.equal(sent.length, 1);
});

test('request IP, User-Agent and _fbp cookie reach the event', async () => {
  const { app, sent } = setup();
  const { pending, ctx } = context();
  await app.fetch(post(BODY, { 'User-Agent': 'Mozilla/5.0 test', Cookie: 'x=1; _fbp=fb.1.1.2' }), ctx);
  await Promise.all(pending);
  assert.equal(sent[0].user_data.client_ip_address, '203.0.113.7');
  assert.equal(sent[0].user_data.client_user_agent, 'Mozilla/5.0 test');
  assert.equal(sent[0].user_data.fbp, 'fb.1.1.2');
});

test('without ctx the booking still answers 201', async () => {
  const { app } = setup();
  assert.equal((await app.fetch(post())).status, 201);
});

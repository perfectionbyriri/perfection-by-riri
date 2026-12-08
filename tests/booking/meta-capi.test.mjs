import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CLICK_COOKIE, META_PIXEL_ID, buildScheduleEvent, capiEnabled, normalizeNameForMeta, normalizePhoneForMeta, readCookie,
  sendScheduleEvent, sha256Hex
} from '../../worker/src/meta-capi.js';
import { loadConfig } from '../../worker/src/config.js';

const NOW = new Date('2026-11-29T20:00:00Z');
const FULL = {
  bookingId: 'bk_1', serviceId: 'svc_x', valueCents: 5000, email: '  A@B.co ', phone: '(425) 845-0045',
  firstName: ' Anna ', lastName: "O'Brien-Smith",
  ip: '203.0.113.7', userAgent: 'Mozilla/5.0 test', cookieHeader: 'a=1; _fbp=fb.1.123.456; _fbc=fb.1.9.abc', now: NOW
};

test('pixel id is the studio dataset', () => {
  assert.equal(META_PIXEL_ID, '1864195751687018');
});

test('sha256Hex matches the known digest', async () => {
  assert.equal(await sha256Hex('test@example.com'), '973dfe463ec85785f5f95af5ba3906eedb2d931c24e69824a89ea65dba4e813b');
});

test('normalizePhoneForMeta adds the US country code and rejects other lengths', () => {
  assert.equal(normalizePhoneForMeta('(425) 845-0045'), '14258450045');
  assert.equal(normalizePhoneForMeta('+1 425 845 0045'), '14258450045');
  assert.equal(normalizePhoneForMeta('845-0045'), null);
  assert.equal(normalizePhoneForMeta(undefined), null);
});

test('readCookie finds a cookie by name', () => {
  assert.equal(readCookie(FULL.cookieHeader, '_fbp'), 'fb.1.123.456');
  assert.equal(readCookie(FULL.cookieHeader, '_fbc'), 'fb.1.9.abc');
  assert.equal(readCookie('a=1', '_fbp'), null);
  assert.equal(readCookie(null, '_fbp'), null);
});

test('buildScheduleEvent builds the Schedule event with hashed contact data', async () => {
  const event = await buildScheduleEvent(FULL);
  assert.deepEqual(event, {
    event_name: 'Schedule',
    event_time: Math.floor(NOW.getTime() / 1000),
    event_id: 'bk_1',
    action_source: 'website',
    event_source_url: 'https://perfectionbyriri.com/book/',
    user_data: {
      em: [await sha256Hex('a@b.co')],
      ph: [await sha256Hex('14258450045')],
      fn: [await sha256Hex('anna')],
      ln: [await sha256Hex('obriensmith')],
      country: [await sha256Hex('us')],
      client_ip_address: '203.0.113.7',
      client_user_agent: 'Mozilla/5.0 test',
      fbp: 'fb.1.123.456',
      fbc: 'fb.1.9.abc'
    },
    custom_data: { value: 50, currency: 'USD', content_ids: ['svc_x'] }
  });
});

test('missing cookies, user agent, IP and invalid contacts are omitted, not sent empty', async () => {
  const event = await buildScheduleEvent({
    ...FULL, email: 'nope', phone: '123', firstName: ' - ', lastName: undefined, ip: null, userAgent: null, cookieHeader: null
  });
  for (const key of ['em', 'ph', 'fn', 'ln', 'country', 'client_ip_address', 'client_user_agent', 'fbp', 'fbc']) {
    assert.ok(!(key in event.user_data), key);
  }
});

test('normalizeNameForMeta keeps lowercase letters only, accents included', () => {
  assert.equal(normalizeNameForMeta(' Anna '), 'anna');
  assert.equal(normalizeNameForMeta("O'Brien-Smith"), 'obriensmith');
  assert.equal(normalizeNameForMeta('Mary Ann'), 'maryann');
  assert.equal(normalizeNameForMeta('José'), 'josé');
  assert.equal(normalizeNameForMeta('Jose\u0301'), 'josé');
  assert.equal(normalizeNameForMeta(' . '), null);
  assert.equal(normalizeNameForMeta(null), null);
});

test('country is sent only with a valid US phone, because the form accepts US numbers only', async () => {
  const event = await buildScheduleEvent({ ...FULL, phone: '123' });
  assert.ok(!('country' in event.user_data));
});

test('fbc falls back to the server-set click cookie when the pixel cookie is missing', async () => {
  assert.equal(CLICK_COOKIE, 'pbr_fbc');
  const fallback = await buildScheduleEvent({ ...FULL, cookieHeader: '_fbp=fb.1.123.456; pbr_fbc=fb.1.8.server' });
  assert.equal(fallback.user_data.fbc, 'fb.1.8.server');
  const both = await buildScheduleEvent({ ...FULL, cookieHeader: '_fbc=fb.1.9.pixel; pbr_fbc=fb.1.8.server' });
  assert.equal(both.user_data.fbc, 'fb.1.9.pixel');
});

test('capiEnabled only in production with real services and a token', () => {
  const on = { environment: 'production', setmoreMockMode: false, paymentsMockMode: false, metaCapiToken: 't' };
  assert.equal(capiEnabled(on), true);
  assert.equal(capiEnabled({ ...on, environment: 'preview' }), false);
  assert.equal(capiEnabled({ ...on, setmoreMockMode: true }), false);
  assert.equal(capiEnabled({ ...on, paymentsMockMode: true }), false);
  assert.equal(capiEnabled({ ...on, metaCapiToken: '' }), false);
  assert.equal(capiEnabled(null), false);
});

test('config reads the Meta keys with safe defaults', () => {
  const config = loadConfig({});
  assert.equal(config.metaCapiToken, '');
  assert.equal(config.metaGraphVersion, 'v26.0');
  assert.equal(config.metaTestEventCode, '');
  const set = loadConfig({ META_CAPI_TOKEN: 'tok', META_GRAPH_VERSION: 'v27.0', META_TEST_EVENT_CODE: 'TEST1' });
  assert.equal(set.metaCapiToken, 'tok');
  assert.equal(set.metaGraphVersion, 'v27.0');
  assert.equal(set.metaTestEventCode, 'TEST1');
});

function recorder(response = () => new Response('{"events_received":1}', { status: 200 })) {
  const calls = [];
  const logs = [];
  return {
    calls, logs,
    fetch: async (url, init) => { calls.push({ url, init }); return response(); },
    log: (name, fields) => logs.push([name, fields])
  };
}

test('sendScheduleEvent posts the event once to the dataset endpoint', async () => {
  const event = await buildScheduleEvent(FULL);
  const r = recorder();
  await sendScheduleEvent(event, { fetch: r.fetch, token: 'tok', graphVersion: 'v26.0', log: r.log });
  assert.equal(r.calls.length, 1);
  assert.equal(r.calls[0].url, 'https://graph.facebook.com/v26.0/1864195751687018/events');
  assert.equal(r.calls[0].init.method, 'POST');
  assert.equal(r.calls[0].init.headers['Content-Type'], 'application/json');
  assert.deepEqual(JSON.parse(r.calls[0].init.body), { data: [event], access_token: 'tok' });
  assert.deepEqual(r.logs, [['meta_capi_sent', { booking_id: 'bk_1', status: 200 }]]);
});

test('test_event_code is added only when given', async () => {
  const event = await buildScheduleEvent(FULL);
  const r = recorder();
  await sendScheduleEvent(event, { fetch: r.fetch, token: 'tok', graphVersion: 'v26.0', testEventCode: 'TEST1', log: r.log });
  assert.equal(JSON.parse(r.calls[0].init.body).test_event_code, 'TEST1');
});

test('a 400 from Meta resolves and logs the status, no retry', async () => {
  const event = await buildScheduleEvent(FULL);
  const r = recorder(() => new Response('{"error":{}}', { status: 400 }));
  await sendScheduleEvent(event, { fetch: r.fetch, token: 'tok', graphVersion: 'v26.0', log: r.log });
  assert.equal(r.calls.length, 1);
  assert.deepEqual(r.logs, [['meta_capi_failed', { booking_id: 'bk_1', status: 400 }]]);
});

test('a hanging request is aborted after the timeout', async () => {
  const event = await buildScheduleEvent(FULL);
  const logs = [];
  const hanging = (url, init) => new Promise((resolve, reject) => {
    init.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
  });
  await sendScheduleEvent(event, { fetch: hanging, token: 'tok', graphVersion: 'v26.0', log: (...a) => logs.push(a), timeoutMs: 20 });
  assert.deepEqual(logs, [['meta_capi_failed', { booking_id: 'bk_1', status: 'timeout' }]]);
});

test('a throwing fetch resolves and logs error', async () => {
  const event = await buildScheduleEvent(FULL);
  const logs = [];
  await sendScheduleEvent(event, { fetch: async () => { throw new TypeError('network'); }, token: 'tok', graphVersion: 'v26.0', log: (...a) => logs.push(a) });
  assert.deepEqual(logs, [['meta_capi_failed', { booking_id: 'bk_1', status: 'error' }]]);
});

test('logs never contain the email, phone or token', async () => {
  const event = await buildScheduleEvent(FULL);
  for (const status of [200, 400]) {
    const r = recorder(() => new Response('{}', { status }));
    await sendScheduleEvent(event, { fetch: r.fetch, token: 'secret-token', graphVersion: 'v26.0', log: r.log });
    const text = JSON.stringify(r.logs);
    for (const leak of ['a@b.co', '4258450045', 'secret-token']) assert.ok(!text.includes(leak), leak);
  }
});

test('the access token never appears in the request URL', async () => {
  const event = await buildScheduleEvent(FULL);
  const r = recorder();
  await sendScheduleEvent(event, { fetch: r.fetch, token: 'secret-token', graphVersion: 'v26.0', log: r.log });
  assert.ok(!r.calls[0].url.includes('secret-token'));
  assert.ok(!r.calls[0].url.includes('access_token'));
});

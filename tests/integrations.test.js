// tests/integrations.test.js — الربط مع Target: رابط التصدير، بعت الموكلين، واستقبال الـ webhook
// Target نفسه مش بيتكلّم: كل الطلبات الخارجة بتترد من fetchMock
import { describe, it, expect, beforeEach, beforeAll, afterEach } from 'vitest';
import { env, SELF } from './setup.js';
import { fetchMock } from 'cloudflare:test';

const SETUP_KEY = 'test-setup-key';
const TGT = 'https://targetcrm.pages.dev';

async function makeOffice() {
  const r = await SELF.fetch('https://x/api/auth/setup', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-setup-key': SETUP_KEY },
    body: JSON.stringify({ office_name: 'مكتب الاختبار', email: 'o@o.com', password: 'password123' }),
  });
  const d = await r.json();
  await env.DB.prepare(`INSERT OR REPLACE INTO subscriptions (office_id, plan, status) VALUES (?, 'pro', 'active')`).bind(d.office_id).run();
  const login = await SELF.fetch('https://x/api/auth/login', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'o@o.com', password: 'password123' }),
  });
  const { token } = await login.json();
  return { officeId: d.office_id, token };
}

const call = (token, path, method = 'GET', body) => SELF.fetch('https://x' + path, {
  method, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token },
  body: body ? JSON.stringify(body) : undefined,
});

async function sign(secret, body) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const s = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(body));
  return 'sha256=' + [...new Uint8Array(s)].map(x => x.toString(16).padStart(2, '0')).join('');
}

beforeAll(() => { fetchMock.activate(); fetchMock.disableNetConnect(); });
afterEach(() => fetchMock.assertNoPendingInterceptors());
beforeEach(() => { env.SETUP_KEY = SETUP_KEY; env.JWT_SECRET = 'test-jwt-secret'; });

describe('export link', () => {
  it('is off by default, works when enabled, dies on rotate/disable', async () => {
    const o = await makeOffice();
    await call(o.token, '/api/clients', 'POST', { name: 'أحمد, "سمير"', phone: '01012345678', email: 'a@a.com', address: 'القاهرة' });
    await call(o.token, '/api/clients', 'POST', { name: '=HACK()', phone: '+966512345678' });

    let st = await (await call(o.token, '/api/integrations')).json();
    expect(st.export.enabled).toBe(false);

    st = await (await call(o.token, '/api/integrations/export', 'POST', { action: 'enable' })).json();
    expect(st.export.csv_url).toMatch(/\/api\/public\/clients-export\/[A-Za-z0-9_-]{30,}\.csv$/);

    const j = await (await SELF.fetch(st.export.json_url)).json();
    expect(j.clients.map(c => c.name)).toEqual(['أحمد, "سمير"', '=HACK()']);
    expect(j.clients[0]).toMatchObject({ phone: '01012345678', email: 'a@a.com', address: 'القاهرة' });

    const csv = await (await SELF.fetch(st.export.csv_url)).text();
    expect(csv.split('\r\n')[0]).toBe('﻿id,external_id,name,phone,email,address,notes,created_at');
    expect(csv).toContain('"أحمد, ""سمير"""');
    expect(csv).toContain("'=HACK()");
    expect(csv).toContain('+966512345678');

    const old = st.export.csv_url;
    st = await (await call(o.token, '/api/integrations/export', 'POST', { action: 'rotate' })).json();
    expect(st.export.csv_url).not.toBe(old);
    expect((await SELF.fetch(old)).status).toBe(404);
    expect((await SELF.fetch(st.export.csv_url)).status).toBe(200);

    await call(o.token, '/api/integrations/export', 'POST', { action: 'disable' });
    expect((await SELF.fetch(st.export.csv_url)).status).toBe(404);
  });

  it('needs login to manage', async () => {
    const r = await SELF.fetch('https://x/api/integrations');
    expect(r.status).toBe(401);
  });
});

describe('push to Target', () => {
  it('rejects bad key format, saves a good one encrypted, pushes new clients', async () => {
    const o = await makeOffice();
    let r = await call(o.token, '/api/integrations/target', 'POST', { api_key: 'nope' });
    expect(r.status).toBe(400);

    fetchMock.get(TGT).intercept({ path: '/api/v1/me', headers: { authorization: 'Bearer tgt_good_key_123456' } })
      .reply(200, { org: { id: 1, name: 'شركة المبيعات' }, key: { name: 'Mowakkil', scope: 'write' } });
    r = await call(o.token, '/api/integrations/target', 'POST', { api_key: 'tgt_good_key_123456' });
    const st = await r.json();
    expect(r.status).toBe(200);
    expect(st.target).toMatchObject({ connected: true, key_last4: '3456', org_name: 'شركة المبيعات', push_clients: true });

    const row = await env.DB.prepare(`SELECT target_key_enc FROM office_integrations WHERE office_id = ?`).bind(o.officeId).first();
    expect(row.target_key_enc).toMatch(/^v1\./);
    expect(row.target_key_enc).not.toContain('tgt_good');

    let sent = null;
    fetchMock.get(TGT).intercept({ path: '/api/v1/leads', method: 'POST' })
      .reply(201, opts => { sent = JSON.parse(opts.body); return { id: 57, created: true }; });
    const cr = await (await call(o.token, '/api/clients', 'POST', { name: 'منى', phone: '01111111111', address: 'الجيزة' })).json();
    for (let i = 0; i < 50 && !sent; i++) await new Promise(res => setTimeout(res, 20));
    expect(sent).toMatchObject({ name: 'منى', phone: '01111111111', city: 'الجيزة', external_id: 'mowakkil-' + cr.id, upsert: true });
  });

  it('wrong key from Target → clear Arabic error, nothing saved', async () => {
    const o = await makeOffice();
    fetchMock.get(TGT).intercept({ path: '/api/v1/me' }).reply(401, { error: 'invalid key' });
    const r = await call(o.token, '/api/integrations/target', 'POST', { api_key: 'tgt_bad_key_123456' });
    expect(r.status).toBe(400);
    const st = await (await call(o.token, '/api/integrations')).json();
    expect(st.target.connected).toBe(false);
  });

  it('push-all sends existing clients in batches', async () => {
    const o = await makeOffice();
    for (const n of ['أ', 'ب', 'ج']) {
      await env.DB.prepare(`INSERT INTO clients (office_id, name, phone) VALUES (?, ?, ?)`).bind(o.officeId, n, '0100000000' + n.length).run();
    }
    fetchMock.get(TGT).intercept({ path: '/api/v1/me' }).reply(200, { org: { name: 'X' } });
    await call(o.token, '/api/integrations/target', 'POST', { api_key: 'tgt_good_key_123456' });
    fetchMock.get(TGT).intercept({ path: '/api/v1/leads', method: 'POST' }).reply(201, { id: 1 }).times(3);
    const res = await (await call(o.token, '/api/integrations/target/push-all', 'POST', { after_id: 0 })).json();
    expect(res).toMatchObject({ pushed: 3, failed: 0, done: true });
  });
});

describe('webhook from Target', () => {
  async function setup() {
    const o = await makeOffice();
    const st = await (await call(o.token, '/api/integrations/webhook', 'POST', { secret: 'whsec_test_secret_abcdef' })).json();
    return { ...o, url: st.webhook.url };
  }
  const payload = (over = {}) => JSON.stringify({
    id: 'dlv_1', event: 'lead.won', created_at: '2026-12-11T10:20:00Z', org: { id: 1, name: 'شركة المبيعات' },
    lead: { id: 57, name: 'كريم عادل', phone: '01022223333', phone_e164: '+201022223333', email: 'k@k.com', city: 'طنطا',
      stage: { key: 'won', name: 'اتقفلت', kind: 'won' }, value: 50000, currency: 'EGP', owner: { name: 'سارة', email: 's@c.com' } },
    ...over,
  });
  const post = async (url, body, { secret = 'whsec_test_secret_abcdef', event = 'lead.won', delivery = 'dlv_1' } = {}) =>
    SELF.fetch(url, { method: 'POST', body, headers: {
      'content-type': 'application/json', 'x-target-event': event, 'x-target-delivery': delivery,
      'x-target-signature': await sign(secret, body),
    } });

  it('creates the client once, rejects bad signatures, ignores other events', async () => {
    const o = await setup();
    expect(o.url).toMatch(/\/api\/public\/target-webhook\/[A-Za-z0-9_-]{30,}$/);

    expect((await post(o.url, payload(), { secret: 'whsec_wrong_secret_xxxxx' })).status).toBe(401);

    const r1 = await (await post(o.url, payload())).json();
    expect(r1).toMatchObject({ ok: true, created: true });
    const c = await env.DB.prepare(`SELECT * FROM clients WHERE id = ?`).bind(r1.client_id).first();
    expect(c).toMatchObject({ office_id: o.officeId, name: 'كريم عادل', phone: '01022223333', email: 'k@k.com', address: 'طنطا' });
    expect(c.notes).toContain('Target');

    // نفس الإشعار تاني → مفيش تكرار
    expect(await (await post(o.url, payload())).json()).toMatchObject({ duplicate: true });
    // إشعار جديد لنفس الرقم → نفس الموكل
    const r3 = await (await post(o.url, payload({ id: 'dlv_2' }), { delivery: 'dlv_2' })).json();
    expect(r3).toMatchObject({ created: false, client_id: r1.client_id });
    // حدث مش مختار
    expect(await (await post(o.url, payload({ event: 'lead.lost' }), { event: 'lead.lost', delivery: 'dlv_3' })).json()).toMatchObject({ ignored: 'lead.lost' });

    const n = await env.DB.prepare(`SELECT COUNT(*) c FROM clients WHERE office_id = ?`).bind(o.officeId).first();
    expect(n.c).toBe(1);
  });

  it('disabled webhook → 404', async () => {
    const o = await setup();
    await call(o.token, '/api/integrations/webhook', 'POST', { enabled: false });
    expect((await post(o.url, payload())).status).toBe(404);
  });
});

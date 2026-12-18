// tests/paddle.test.js — الدفع الأونلاين عن طريق Paddle:
// التوقيع لازم يكون صح، الباقة بتتعرف من رقم السعر (مش من كلام العميل)، الإشعار المكرر ما يمدّش الباقة مرتين،
// والمكتب المقفول يقدر يبدأ الدفع عشان يجدّد.
import { describe, it, expect, beforeEach } from 'vitest';
import { env, SELF } from './setup.js';
import { verifyPaddleSignature, publicRoutes } from '../worker/routes/paddle.js';

const SECRET = 'pdl_ntfset_test_secret';
const PRICES = { starter: 'pri_starter01', pro: 'pri_pro01', lifetime_pro: 'pri_lifepro01' };

async function sign(body, ts = Math.floor(Date.now() / 1000), secret = SECRET) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const s = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${ts}:${body}`));
  return `ts=${ts};h1=` + [...new Uint8Array(s)].map(x => x.toString(16).padStart(2, '0')).join('');
}

const hook = async (evt, sigOverride) => {
  const body = JSON.stringify(evt);
  return SELF.fetch('https://x/api/paddle/webhook', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'paddle-signature': sigOverride ?? await sign(body) },
    body,
  });
};

const completed = (officeId, priceId, extra = {}) => ({
  event_id: 'evt_' + Math.random().toString(36).slice(2),
  event_type: 'transaction.completed',
  data: {
    id: 'txn_' + Math.random().toString(36).slice(2),
    custom_data: { office_id: String(officeId) },
    items: [{ price: { id: priceId } }],
    currency_code: 'USD',
    details: { totals: { grand_total: '3999' } },
    ...extra,
  },
});

let seq = 0;
async function makeOffice({ status = 'trial' } = {}) {
  const id = 70000 + Math.floor(Math.random() * 1e6);
  const email = `pdl${++seq}-${Date.now()}@t.com`;
  await env.DB.prepare(`INSERT INTO offices (id, name, status, trial_ends_at) VALUES (?,?,?,?)`)
    .bind(id, 'مكتب ' + seq, status, new Date(Date.now() + 7 * 86400000).toISOString()).run();
  const { hashPassword } = await import('../worker/lib/crypto.js');
  const { hash, salt } = await hashPassword('password123');
  await env.DB.prepare(`INSERT INTO users (office_id, email, password_hash, salt, role, full_name) VALUES (?,?,?,?,'admin','أحمد')`)
    .bind(id, email, hash, salt).run();
  await env.DB.prepare(`INSERT INTO subscriptions (office_id, plan, status) VALUES (?, 'pro', 'trial')`).bind(id).run();
  const r = await SELF.fetch('https://x/api/auth/login', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password: 'password123' }),
  });
  return { id, email, token: (await r.json()).token };
}
const sub = (id) => env.DB.prepare(
  `SELECT o.status, s.plan, s.status AS sub_status, s.expires_at, s.payment_method, s.payment_ref
   FROM offices o JOIN subscriptions s ON s.office_id = o.id WHERE o.id = ?`).bind(id).first();

// قيم Paddle الوهمية متعرّفة في vitest.config.js (نفس PRICES و SECRET اللي هنا)
beforeEach(() => { env.JWT_SECRET = 'test-jwt-secret'; });

describe('signature', () => {
  it('accepts a good one, rejects wrong secret, changed body and old timestamps', async () => {
    const body = '{"a":1}';
    const now = Math.floor(Date.now() / 1000);
    expect(await verifyPaddleSignature(SECRET, await sign(body, now), body, now)).toBe(true);
    expect(await verifyPaddleSignature(SECRET, await sign(body, now, 'other'), body, now)).toBe(false);
    expect(await verifyPaddleSignature(SECRET, await sign(body, now), '{"a":2}', now)).toBe(false);
    expect(await verifyPaddleSignature(SECRET, await sign(body, now - 3600), body, now)).toBe(false);
    expect(await verifyPaddleSignature('', await sign(body, now), body, now)).toBe(false);
    expect(await verifyPaddleSignature(SECRET, 'garbage', body, now)).toBe(false);
  });
});

describe('config & checkout', () => {
  it('is off when not configured', async () => {
    const h = publicRoutes.find(r => r.path === '/api/paddle/config').handler;
    const off = await (await h({ env: { ...env, PADDLE_CLIENT_TOKEN: '' }, request: new Request('https://x') })).json();
    expect(off.enabled).toBe(false);
    const on = await (await SELF.fetch('https://x/api/paddle/config')).json();
    expect(on).toMatchObject({ enabled: true, environment: 'sandbox', client_token: 'test_clienttoken123' });
  });

  it('gives the price id and office data, and refuses unknown plans', async () => {
    const o = await makeOffice();
    const call = (plan) => SELF.fetch('https://x/api/paddle/checkout', {
      method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + o.token },
      body: JSON.stringify({ plan }),
    });
    const j = await (await call('pro')).json();
    expect(j).toMatchObject({ environment: 'sandbox', price_id: 'pri_pro01', custom_data: { office_id: String(o.id) }, email: o.email });
    expect((await call('plus')).status).toBe(400); // مالوش سعر في Paddle
    expect((await SELF.fetch('https://x/api/paddle/checkout', { method: 'POST', body: '{}' })).status).toBe(401);
  });

  it('a locked office can still start a payment to renew', async () => {
    const o = await makeOffice();
    await env.DB.prepare(`UPDATE offices SET status = 'suspended', trial_ends_at = ? WHERE id = ?`)
      .bind(new Date(Date.now() - 86400000).toISOString(), o.id).run();
    await env.DB.prepare(`UPDATE subscriptions SET status = 'expired' WHERE office_id = ?`).bind(o.id).run();
    const r = await SELF.fetch('https://x/api/paddle/checkout', {
      method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + o.token },
      body: JSON.stringify({ plan: 'starter' }),
    });
    expect(r.status).toBe(200);
  });
});

describe('webhook', () => {
  it('rejects a bad signature and changes nothing', async () => {
    const o = await makeOffice();
    const r = await hook(completed(o.id, 'pri_pro01'), 'ts=1;h1=deadbeef');
    expect(r.status).toBe(401);
    expect((await sub(o.id)).sub_status).toBe('trial');
  });

  it('activates the plan from the price id, uses the billing period, and ignores a repeat', async () => {
    const o = await makeOffice();
    const ends = new Date(Date.now() + 30 * 86400000).toISOString();
    const evt = completed(o.id, 'pri_starter01', { subscription_id: 'sub_1', billing_period: { starts_at: new Date().toISOString(), ends_at: ends } });
    // العميل يقدر يكتب أي حاجة في custom_data — الباقة لازم تيجي من السعر
    evt.data.custom_data.plan = 'lifetime_pro';
    expect((await hook(evt)).status).toBe(200);
    let s = await sub(o.id);
    expect(s).toMatchObject({ status: 'active', plan: 'starter', sub_status: 'active', payment_method: 'paddle', payment_ref: evt.data.id });
    expect(Date.parse(s.expires_at) - Date.parse(ends)).toBe(86400000);

    const before = s.expires_at;
    expect((await hook(evt)).status).toBe(200);
    s = await sub(o.id);
    expect(s.expires_at).toBe(before);
    const n = await env.DB.prepare('SELECT COUNT(*) c FROM paddle_events WHERE office_id = ?').bind(o.id).first();
    expect(n.c).toBe(1);
  });

  it('lifetime plan has no end date', async () => {
    const o = await makeOffice();
    expect((await hook(completed(o.id, 'pri_lifepro01'))).status).toBe(200);
    const s = await sub(o.id);
    expect(s).toMatchObject({ plan: 'lifetime_pro', sub_status: 'active', expires_at: null });
  });

  it('unknown price or missing office is recorded but does not activate', async () => {
    const o = await makeOffice();
    expect((await hook(completed(o.id, 'pri_unknown'))).status).toBe(200);
    expect((await sub(o.id)).sub_status).toBe('trial');
    const e = await env.DB.prepare(`SELECT result FROM paddle_events WHERE office_id = ?`).bind(o.id).first();
    expect(e.result).toBe('ignored:no-office-or-plan');
  });
});

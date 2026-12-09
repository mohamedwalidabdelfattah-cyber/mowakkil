// tests/web-push.test.js — إشعارات الجهاز (Web Push) من أولها لآخرها:
// اشتراك جهاز ← حدث بيعمل إشعار ← push بيتبعت فوراً، متشفر صح (RFC 8291) وبتوقيع VAPID سليم ← الجهاز الميت بيتمسح
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { env, SELF } from './setup.js';
import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import worker from '../worker/index.js';
import { b64u, ub64u, encryptPayload } from '../worker/services/web-push.js';
import { pushDigest } from '../worker/services/push-digest.js';

const SETUP_KEY = 'test-setup-key';
const enc = new TextEncoder();
const PUSH_HOST = 'https://fcm.googleapis.com/fcm/send/';

async function hkdf(salt, ikm, info, bytes) {
  const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, bytes * 8));
}
const cat = (...p) => { const o = new Uint8Array(p.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of p) { o.set(x, i); i += x.length; } return o; };

// جهاز وهمي: مفاتيحه زي ما المتصفح بيعملها
async function makeDevice(n = 1) {
  const kp = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const pub = new Uint8Array(await crypto.subtle.exportKey('raw', kp.publicKey));
  const auth = crypto.getRandomValues(new Uint8Array(16));
  return { kp, pub, auth, json: { endpoint: PUSH_HOST + 'device-' + n + '-' + 'x'.repeat(40), keys: { p256dh: b64u(pub), auth: b64u(auth) } } };
}
// فك التشفير زي ما المتصفح بيعمل (الجانب التاني من RFC 8291)
async function decrypt(dev, body) {
  const salt = body.slice(0, 16);
  const idlen = body[20];
  const asPub = body.slice(21, 21 + idlen);
  const cipher = body.slice(21 + idlen);
  const asKey = await crypto.subtle.importKey('raw', asPub, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const ecdh = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: asKey }, dev.kp.privateKey, 256));
  const ikm = await hkdf(dev.auth, ecdh, cat(enc.encode('WebPush: info\0'), dev.pub, asPub), 32);
  const cek = await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);
  const key = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['decrypt']);
  const plain = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: nonce }, key, cipher));
  expect(plain[plain.length - 1]).toBe(2);
  return JSON.parse(new TextDecoder().decode(plain.slice(0, -1)));
}
async function verifyVapid(authHeader, endpoint) {
  const m = /^vapid t=([^,]+), k=(.+)$/.exec(authHeader);
  expect(m).toBeTruthy();
  const [h, b, s] = m[1].split('.');
  const pub = await crypto.subtle.importKey('raw', ub64u(m[2]), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
  const valid = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, pub, ub64u(s), enc.encode(h + '.' + b));
  expect(valid).toBe(true);
  const claims = JSON.parse(new TextDecoder().decode(ub64u(b)));
  expect(claims.aud).toBe(new URL(endpoint).origin);
  expect(claims.exp).toBeGreaterThan(Date.now() / 1000);
  expect(m[2]).toBe(env.VAPID_PUBLIC_KEY);
}

async function makeOffice(name, email) {
  const r = await SELF.fetch('https://x/api/auth/setup', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-setup-key': SETUP_KEY },
    body: JSON.stringify({ office_name: name, email, password: 'password123' }),
  });
  const d = await r.json();
  await env.DB.prepare(`INSERT OR REPLACE INTO subscriptions (office_id, plan, status) VALUES (?, 'pro', 'active')`).bind(d.office_id).run();
  const login = await SELF.fetch('https://x/api/auth/login', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password: 'password123' }),
  });
  const { token } = await login.json();
  return { office_id: d.office_id, token };
}
// مكتب تاني (الـ setup بيشتغل مرة واحدة بس)
async function makeSecondOffice(name, email) {
  await env.DB.prepare(`INSERT INTO offices (name, status) VALUES (?, 'active')`).bind(name).run();
  const off = await env.DB.prepare('SELECT id FROM offices WHERE name = ?').bind(name).first();
  const { hashPassword } = await import('../worker/lib/crypto.js');
  const { hash, salt } = await hashPassword('password123');
  await env.DB.prepare(`INSERT INTO users (office_id, email, password_hash, salt, role) VALUES (?,?,?,?,'admin')`).bind(off.id, email, hash, salt).run();
  await env.DB.prepare(`INSERT OR REPLACE INTO subscriptions (office_id, plan, status) VALUES (?, 'pro', 'active')`).bind(off.id).run();
  const login = await SELF.fetch('https://x/api/auth/login', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password: 'password123' }),
  });
  return { office_id: off.id, token: (await login.json()).token };
}
const api = (token, path, method = 'GET', body) => SELF.fetch('https://x' + path, {
  method, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token },
  body: body ? JSON.stringify(body) : undefined,
});

const lower = (h) => {
  let pairs = [];
  if (Array.isArray(h)) for (let i = 0; i < h.length; i += 2) pairs.push([h[i], h[i + 1]]);
  else if (h && typeof h.entries === 'function') pairs = [...h.entries()];
  else pairs = Object.entries(h || {});
  return Object.fromEntries(pairs.map(([k, v]) => [String(k).toLowerCase(), String(v)]));
};
let sent = [];       // الطلبات اللي راحت لخدمة الـ push
let pushStatus = 201;

beforeEach(async () => {
  env.SETUP_KEY = SETUP_KEY;
  env.JWT_SECRET = 'test-jwt-secret';
  sent = []; pushStatus = 201;
  // خدمة الـ push الوهمية (الـ worker بيتنادى مباشرة في نفس السياق، فالـ spy بيلقط طلباته)
  const realFetch = globalThis.fetch;
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = typeof input === 'string' ? input : input.url;
    if (url.startsWith(PUSH_HOST)) {
      sent.push({ url, headers: lower(init.headers), body: new Uint8Array(init.body) });
      return new Response(null, { status: pushStatus });
    }
    return realFetch(input, init);
  });
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe('web push', () => {
  it('encryption round-trips (RFC 8291)', async () => {
    const dev = await makeDevice();
    const body = await encryptPayload(dev.json.keys.p256dh, dev.json.keys.auth, JSON.stringify({ title: 'جلسة بكرة' }));
    expect((await decrypt(dev, body)).title).toBe('جلسة بكرة');
  });

  it('a new event reaches the subscribed device right away, opening the right page', async () => {
    const a = await makeOffice('A', 'a@a.com');
    const prefs = await (await api(a.token, '/api/notifications/prefs')).json();
    expect(prefs.push.configured).toBe(true);
    // من غير ساعات الهدوء عشان الاختبار ميتأثرش بالساعة
    expect((await api(a.token, '/api/notifications/prefs', 'PATCH', { quiet_hours: false })).status).toBe(200);
    const dev = await makeDevice();
    expect((await api(a.token, '/api/notifications/push/subscribe', 'POST', dev.json)).status).toBe(200);

    // بنكلّم الـ worker مباشرة عشان نستنى شغل ctx.waitUntil (الإرسال بعد الرد)
    const ctx = createExecutionContext();
    const r = await worker.fetch(new Request('https://x/api/clients', {
      method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + a.token },
      body: JSON.stringify({ name: 'موكل جديد', phone: '01000000000' }),
    }), env, ctx);
    expect(r.status).toBeLessThan(300);
    expect(sent.length).toBe(0); // الرد رجع قبل الإرسال
    await waitOnExecutionContext(ctx);
    expect(sent.length).toBe(1);
    expect(sent[0].url).toBe(dev.json.endpoint);
    expect(sent[0].headers['content-encoding']).toBe('aes128gcm');
    await verifyVapid(sent[0].headers.authorization, dev.json.endpoint);
    const msg = await decrypt(dev, sent[0].body);
    expect(msg.title).toContain('موكل');
    expect(msg.link).toBeTruthy();

    // نفس الإشعار ميتبعتش تاني في الفحص الدوري
    sent = [];
    await pushDigest(env);
    expect(sent.length).toBe(0);
  });

  it('other offices do not get it', async () => {
    const a = await makeOffice('A', 'a@a.com');
    const b = await makeSecondOffice('B', 'b@b.com');
    await api(b.token, '/api/notifications/prefs', 'PATCH', { quiet_hours: false });
    const devB = await makeDevice(2);
    await api(b.token, '/api/notifications/push/subscribe', 'POST', devB.json);
    const ctx = createExecutionContext();
    await worker.fetch(new Request('https://x/api/clients', {
      method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + a.token },
      body: JSON.stringify({ name: 'موكل', phone: '01000000001' }),
    }), env, ctx);
    await waitOnExecutionContext(ctx);
    await pushDigest(env);
    expect(sent.length).toBe(0);
  });

  it('cron delivers reminders made outside a request, and drops dead devices (410)', async () => {
    const a = await makeOffice('A', 'a@a.com');
    await api(a.token, '/api/notifications/prefs', 'PATCH', { quiet_hours: false });
    const dev = await makeDevice();
    await api(a.token, '/api/notifications/push/subscribe', 'POST', dev.json);
    // تذكير جلسة اتعمل من الـ cron (مفيش طلب)
    await env.DB.prepare(
      `INSERT INTO notifications (office_id, type, title, body, link, priority, reference_type, reference_id)
       VALUES (?, 'session_reminder', 'جلسة بكرة — أحمد', 'قضية 12', '#case-5', 'high', 'session', 99)`
    ).bind(a.office_id).run();
    await pushDigest(env);
    expect(sent.length).toBe(1);
    expect(sent[0].headers.urgency).toBe('high');
    const msg = await decrypt(dev, sent[0].body);
    expect(msg).toMatchObject({ title: 'جلسة بكرة — أحمد', link: '#case-5' });

    // الجهاز اتمسح التطبيق منه → 410 → الاشتراك يتشال
    pushStatus = 410; sent = [];
    await env.DB.prepare(`INSERT INTO notifications (office_id, type, title) VALUES (?, 'task_due', 'مهمة مستحقة النهارده')`).bind(a.office_id).run();
    await pushDigest(env);
    expect(sent.length).toBe(1);
    const left = await env.DB.prepare('SELECT COUNT(*) AS c FROM push_subscriptions').first();
    expect(left.c).toBe(0);
  });
});

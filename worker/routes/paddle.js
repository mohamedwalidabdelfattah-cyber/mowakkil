// worker/routes/paddle.js
// الدفع الأونلاين عن طريق Paddle (هو اللي بيبيع للعميل ويحسب الضريبة، وبيحوّل لنا الصافي)
//
// الإعدادات (wrangler.toml [vars] + secret):
//   PADDLE_ENV            = "sandbox" أو "production"
//   PADDLE_CLIENT_TOKEN   = توكن الواجهة (test_... أو live_...) — مش سري، بيتحط في الصفحة
//   PADDLE_PRICES         = JSON: {"starter":"pri_...","pro":"pri_...","plus":"pri_...","lifetime_basic":"pri_...","lifetime_pro":"pri_..."}
//   PADDLE_WEBHOOK_SECRET = سر الإشعارات (wrangler secret put PADDLE_WEBHOOK_SECRET) — سري
//
// المسار:
//   1) الواجهة بتطلب /api/paddle/checkout → بنرجّع رقم السعر + بيانات المكتب
//   2) Paddle.js بيفتح صفحة الدفع، والعميل يدفع بالكارت / Apple Pay / Google Pay
//   3) Paddle بيبعت transaction.completed على /api/paddle/webhook (موقّع)
//      → نتأكد من التوقيع، ونعرف الباقة من رقم السعر (مش من كلام العميل)، ونفعّل الباقة
//   التجديد الشهري: Paddle بيكرر نفس الإشعار كل شهر وبنفس custom_data، فالباقة بتتمد لوحدها

import { ok, fail } from '../lib/response.js';
import { safeJson } from '../lib/validation.js';
import { activatePlan, isLifetime, PLAN_LABELS } from '../services/subscription-control.js';
import { alertOwner } from '../lib/monitor.js';

export const publicRoutes = [
  { method: 'GET',  path: '/api/paddle/config',  handler: getConfig },
  { method: 'POST', path: '/api/paddle/webhook', handler: webhook },
];

export const officeRoutes = [
  { method: 'POST', path: '/api/paddle/checkout', handler: checkout },
];

const SIG_TOLERANCE_SEC = 5 * 60;

// ============================================================
// الإعدادات
// ============================================================
export function paddlePrices(env) {
  try {
    const p = typeof env.PADDLE_PRICES === 'string' ? JSON.parse(env.PADDLE_PRICES) : (env.PADDLE_PRICES || {});
    const out = {};
    for (const [plan, id] of Object.entries(p || {})) {
      if (PLAN_LABELS[plan] && plan !== 'free' && /^pri_[a-z0-9]+$/i.test(String(id))) out[plan] = String(id);
    }
    return out;
  } catch { return {}; }
}

const planForPrice = (env, priceId) =>
  Object.entries(paddlePrices(env)).find(([, id]) => id === priceId)?.[0] || null;

export function paddleEnabled(env) {
  return !!(env.PADDLE_CLIENT_TOKEN && Object.keys(paddlePrices(env)).length);
}

async function getConfig({ env, request }) {
  if (!paddleEnabled(env)) return ok(env, { enabled: false }, 200, request);
  return ok(env, {
    enabled: true,
    environment: env.PADDLE_ENV === 'production' ? 'production' : 'sandbox',
    client_token: env.PADDLE_CLIENT_TOKEN,
    plans: Object.keys(paddlePrices(env)),
  }, 200, request);
}

// ============================================================
// بدء الدفع (المكتب)
// ============================================================
async function checkout({ request, env, authUser, officeId }) {
  if (!paddleEnabled(env)) return fail(env, 'الدفع الأونلاين مش متفعّل لسه', 503, {}, request);
  const b = await safeJson(request);
  const plan = b?.plan;
  const priceId = paddlePrices(env)[plan];
  if (!priceId) return fail(env, 'الباقة غلط', 400, {}, request);

  const u = await env.DB.prepare('SELECT email FROM users WHERE id = ?').bind(authUser.user_id).first();
  return ok(env, {
    environment: env.PADDLE_ENV === 'production' ? 'production' : 'sandbox',
    client_token: env.PADDLE_CLIENT_TOKEN,
    price_id: priceId,
    custom_data: { office_id: String(officeId), user_id: String(authUser.user_id) },
    email: u?.email && /@/.test(u.email) ? u.email : null,
  }, 200, request);
}

// ============================================================
// التوقيع: Paddle-Signature: ts=...;h1=...   ←  HMAC-SHA256(secret, `${ts}:${rawBody}`)
// ============================================================
const hex = (buf) => [...new Uint8Array(buf)].map(x => x.toString(16).padStart(2, '0')).join('');

function safeEqual(a, b) {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

export async function verifyPaddleSignature(secret, header, rawBody, nowSec = Math.floor(Date.now() / 1000)) {
  if (!secret || !header) return false;
  const parts = String(header).split(';').map(s => s.trim().split('='));
  const ts = parts.find(([k]) => k === 'ts')?.[1];
  const sigs = parts.filter(([k]) => k === 'h1').map(([, v]) => (v || '').toLowerCase());
  if (!ts || !/^\d+$/.test(ts) || !sigs.length) return false;
  if (Math.abs(nowSec - Number(ts)) > SIG_TOLERANCE_SEC) return false;
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const expected = hex(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${ts}:${rawBody}`)));
  return sigs.some(s => safeEqual(s, expected));
}

// ============================================================
// الإشعارات (Paddle → إحنا)
// ============================================================
async function webhook({ request, env }) {
  const raw = await request.text();
  const valid = await verifyPaddleSignature(env.PADDLE_WEBHOOK_SECRET, request.headers.get('paddle-signature'), raw);
  if (!valid) return fail(env, 'توقيع غلط', 401, {}, request);

  let evt;
  try { evt = JSON.parse(raw); } catch { return fail(env, 'JSON غلط', 400, {}, request); }
  const eventId = String(evt?.event_id || '');
  const type = String(evt?.event_type || '');
  const d = evt?.data || {};
  if (!eventId || !type) return fail(env, 'إشعار ناقص', 400, {}, request);

  // نفس الإشعار ممكن ييجي أكتر من مرة — بنحجزه الأول، واللي يتكرر بنرد عليه 200 من غير ما نعمل حاجة
  const claim = await env.DB.prepare(
    `INSERT OR IGNORE INTO paddle_events (event_id, event_type, transaction_id, subscription_id) VALUES (?,?,?,?)`
  ).bind(eventId, type, d.id || null, d.subscription_id || null).run();
  if (!claim.meta.changes) return ok(env, { ok: true, duplicate: true }, 200, request);

  const done = (result, extra = {}) => env.DB.prepare(
    `UPDATE paddle_events SET result = ?, office_id = ?, plan = ?, amount = ?, currency = ? WHERE event_id = ?`
  ).bind(result, extra.officeId ?? null, extra.plan ?? null, extra.amount ?? null, extra.currency ?? null, eventId).run();

  try {
    if (type === 'transaction.completed') {
      const officeId = Number(d.custom_data?.office_id) || null;
      const priceId = d.items?.[0]?.price?.id || d.items?.[0]?.price_id || null;
      const plan = planForPrice(env, priceId);
      const currency = d.currency_code || null;
      const amount = Number(d.details?.totals?.grand_total) / 100 || 0;
      const info = { officeId, plan, amount, currency };

      if (!officeId || !plan) {
        await done('ignored:no-office-or-plan', info);
        await alertOwner(env, {
          key: `paddle:${eventId}`, force: true,
          title: '⚠️ دفعة Paddle من غير مكتب أو باقة معروفة',
          body: `العملية ${d.id || '?'} · السعر ${priceId || '?'} · مكتب ${officeId || '?'} — فعّلها يدوي من لوحة الإدارة`,
        }).catch(() => {});
        return ok(env, { ok: true }, 200, request);
      }

      // الشهري: لحد نهاية الفترة اللي Paddle حاسبها + يوم سماح (التجديد بيوصل في آخر يوم)
      let until = null;
      const ends = d.billing_period?.ends_at ? Date.parse(d.billing_period.ends_at) : NaN;
      if (!isLifetime(plan) && Number.isFinite(ends) && ends > Date.now()) until = new Date(ends + 86400000).toISOString();

      await activatePlan(env, {
        officeId, plan, until, days: 30,
        reason: `دفع أونلاين (Paddle) ${PLAN_LABELS[plan]}`,
        payment: { amount, method: 'paddle', ref: d.id || eventId },
      });
      await done('activated', info);

      const o = await env.DB.prepare('SELECT name, name_ar FROM offices WHERE id = ?').bind(officeId).first();
      await alertOwner(env, {
        key: `paddle:${eventId}`, force: true,
        title: `💳 دفعة أونلاين — ${o?.name_ar || o?.name || 'مكتب #' + officeId}`,
        body: `الباقة ${PLAN_LABELS[plan]} · ${amount} ${currency || ''} · ${d.subscription_id ? 'اشتراك/تجديد' : 'مرة واحدة'} — اتفعّلت أوتوماتيك`,
      }).catch(() => {});
      return ok(env, { ok: true }, 200, request);
    }

    if (type === 'subscription.canceled' || type === 'subscription.past_due') {
      const officeId = Number(d.custom_data?.office_id) || null;
      await done('noted', { officeId });
      // مش بنقفل حاجة هنا: الباقة بتفضل لحد تاريخ نهايتها، وبعدها نظام التجديد العادي بيشتغل
      await alertOwner(env, {
        key: `paddle:${eventId}`, force: true,
        title: type === 'subscription.canceled' ? '🛑 اشتراك Paddle اتلغى' : '⚠️ تجديد Paddle متأخر (الكارت رفض)',
        body: `مكتب #${officeId || '?'} · ${d.id || ''}`,
      }).catch(() => {});
      return ok(env, { ok: true }, 200, request);
    }

    await done('ignored:type');
    return ok(env, { ok: true }, 200, request);
  } catch (e) {
    // نشيل الحجز عشان Paddle يعيد المحاولة
    await env.DB.prepare('DELETE FROM paddle_events WHERE event_id = ?').bind(eventId).run().catch(() => {});
    console.error('paddle webhook failed', e?.message);
    return fail(env, 'حصلت مشكلة، هنحاول تاني', 500, {}, request);
  }
}

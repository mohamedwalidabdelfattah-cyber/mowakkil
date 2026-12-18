// worker/routes/payment-requests.js
// طلبات الدفع اليدوي

import { ok, fail } from '../lib/response.js';
import { audit } from '../lib/audit.js';
import { toInt, safeJson, isStr } from '../lib/validation.js';
import { getSubscription } from '../middleware/feature-gate.js';
import { activatePlan, notifyOffice, PLAN_LABELS } from '../services/subscription-control.js';
import { alertOwner } from '../lib/monitor.js';

// ============================================================
// Routes
// ============================================================
export const publicRoutes = [
  { method: 'GET', path: '/api/payment-requests/info', handler: getPaymentInfo },
];

export const officeRoutes = [
  { method: 'POST', path: '/api/payment-requests',              handler: createRequest },
  { method: 'GET',  path: '/api/payment-requests/my',           handler: myRequests },
  // العميل يلغي طلبه المعلّق (لو اختار باقة أو مدة غلط) — نفس المسار عشان يشتغل حتى والحساب مقفول
  { method: 'DELETE', path: '/api/payment-requests/my',         handler: cancelMyRequest },
];

export const superadminRoutes = [
  { method: 'GET',    path: '/api/superadmin/payment-requests',                      handler: listRequests },
  { method: 'GET',    path: /^\/api\/superadmin\/payment-requests\/(\d+)$/,          handler: getRequest },
  { method: 'POST',   path: /^\/api\/superadmin\/payment-requests\/(\d+)\/approve$/, handler: approveRequest },
  { method: 'POST',   path: /^\/api\/superadmin\/payment-requests\/(\d+)\/reject$/,  handler: rejectRequest },
  // بيانات التحويل البنكي — للمالك بس (مش متعرّفة في sa-permissions.js)
  { method: 'GET',    path: '/api/superadmin/payment-settings',                      handler: getPaymentSettings },
  { method: 'PUT',    path: '/api/superadmin/payment-settings',                      handler: savePaymentSettings },
];

// ============================================================
// إعدادات الدفع
// ============================================================
const PAYMENT_INFO = {
  vodafone_cash: {
    enabled: true,
    number: '01155288607',
    name: 'power media',
  },
  instapay: {
    enabled: true,
    number: '01155288607',
    name: 'power media',
  },
  // price بالجنيه (مصر)، price_sar بالريال (السعودية) — نفس أسعار صفحة الباقات (جدول plan_features)
  // السنوي = سعر 10 شهور: العميل بيوفّر شهرين، وعمر السنوي ما يبقى أغلى من 12 شهر
  // باقات «مدى الحياة» اتقفلت للبيع الجديد (migration 064)؛ المشتركين فيها فعلاً زي ما هم
  plans: {
    starter: { name: 'الأساسية',   price: 199, price_sar: 149, price_year: 1990, price_sar_year: 1490, type: 'monthly' },
    pro:     { name: 'الاحترافية', price: 399, price_sar: 299, price_year: 3990, price_sar_year: 2990, type: 'monthly' },
    plus:    { name: 'المتقدمة',   price: 799, price_sar: 599, price_year: 7990, price_sar_year: 5990, type: 'monthly' },
  },
};

export const PERIODS = { monthly: { label: 'شهري', days: 30 }, yearly: { label: 'سنوي', days: 365 } };
// مصدر الأسعار الوحيد: جدول plan_features (بيتعدّل من السوبر أدمن ← الباقات والأسعار، وصفحة الباقات بتقرا منه).
// الأسعار المكتوبة فوق احتياطي بس: لو الصف ناقص أو السعر مش رقم موجب، بنستخدم القيمة الاحتياطية لنفس الخانة.
export async function loadPlans(env) {
  const out = {};
  for (const [k, v] of Object.entries(PAYMENT_INFO.plans)) out[k] = { ...v };
  try {
    const { results } = await env.DB.prepare(
      `SELECT plan, price_egp, price_sar, price_egp_year, price_sar_year FROM plan_features WHERE is_active = 1 AND plan IN ('starter','pro','plus')`
    ).all();
    const pos = (n) => (Number.isFinite(Number(n)) && Number(n) > 0 ? Number(n) : null);
    for (const r of results || []) {
      const t = out[r.plan]; if (!t) continue;
      t.price = pos(r.price_egp) ?? t.price;
      t.price_sar = pos(r.price_sar) ?? t.price_sar;
      t.price_year = pos(r.price_egp_year) ?? t.price_year;
      t.price_sar_year = pos(r.price_sar_year) ?? t.price_sar_year;
    }
  } catch { /* الجدول مش جاهز: الاحتياطي */ }
  return out;
}

export function planAmount(plan, period, currency, plans = PAYMENT_INFO.plans) {
  const p = plans[plan];
  if (!p) return null;
  const yearly = period === 'yearly';
  return currency === 'SAR' ? (yearly ? p.price_sar_year : p.price_sar) : (yearly ? p.price_year : p.price);
}

// ============================================================
// التحويل البنكي الدولي (للمكاتب السعودية) — بيانات الحساب مش في الكود:
//   1) من لوحة السوبر أدمن ← طلبات الدفع ← «إعدادات التحويل البنكي» (جدول platform_settings، المفتاح bank_transfer)
//   2) لو مفيش حاجة محفوظة هناك: من wrangler.toml [vars] BANK_TRANSFER_NAME / _BANK / _IBAN / _SWIFT
// لو IBAN أو اسم المستفيد فاضيين، أو المالك قافله → الطريقة دي مقفولة والمكتب السعودي بيشوف الواتساب زي الأول
// ============================================================
const BANK_KEY = 'bank_transfer';

async function readBankSettings(env) {
  try {
    const row = await env.DB.prepare('SELECT value FROM platform_settings WHERE key = ?').bind(BANK_KEY).first();
    return row ? JSON.parse(row.value) : null;
  } catch { return null; } // الجدول لسه مش موجود
}

export async function loadBankTransfer(env) {
  const saved = await readBankSettings(env);
  if (!saved) return bankTransferInfo(env);
  if (!saved.enabled) return { enabled: false };
  return bankTransferInfo({
    BANK_TRANSFER_NAME: saved.beneficiary, BANK_TRANSFER_BANK: saved.bank_name,
    BANK_TRANSFER_IBAN: saved.iban, BANK_TRANSFER_SWIFT: saved.swift,
  });
}

export function bankTransferInfo(env) {
  const iban = String(env?.BANK_TRANSFER_IBAN || '').replace(/\s+/g, '').toUpperCase();
  const name = String(env?.BANK_TRANSFER_NAME || '').trim();
  if (!iban || !name) return { enabled: false };
  return {
    enabled: true,
    beneficiary: name,
    bank_name: String(env.BANK_TRANSFER_BANK || '').trim() || null,
    iban,
    swift: String(env.BANK_TRANSFER_SWIFT || '').replace(/\s+/g, '').toUpperCase() || null,
    currency: 'SAR',
  };
}

const METHOD_LABELS = { vodafone_cash: 'فودافون كاش', instapay: 'إنستاباي', bank_transfer: 'تحويل بنكي دولي' };

// ============================================================
// 1) جلب معلومات الدفع (Public)
// ============================================================
async function getPaymentInfo({ env } = {}) {
  return ok(null, { data: { ...PAYMENT_INFO, plans: await loadPlans(env), bank_transfer: await loadBankTransfer(env) } });
}

// ============================================================
// إعدادات التحويل البنكي (المالك من لوحة السوبر أدمن)
// ============================================================
async function getPaymentSettings({ env }) {
  const saved = await readBankSettings(env);
  const fromEnv = bankTransferInfo(env);
  const cur = saved || (fromEnv.enabled
    ? { enabled: true, beneficiary: fromEnv.beneficiary, bank_name: fromEnv.bank_name, iban: fromEnv.iban, swift: fromEnv.swift }
    : { enabled: false, beneficiary: '', bank_name: '', iban: '', swift: '' });
  return ok(env, { bank_transfer: cur, live: await loadBankTransfer(env) });
}

async function savePaymentSettings({ request, env, superAdmin }) {
  const b = await safeJson(request);
  const t = b?.bank_transfer;
  if (!t || typeof t !== 'object') return fail(env, 'البيانات ناقصة', 400);
  const clean = {
    enabled: !!t.enabled,
    beneficiary: String(t.beneficiary || '').trim().slice(0, 120),
    bank_name: String(t.bank_name || '').trim().slice(0, 120),
    iban: String(t.iban || '').replace(/\s+/g, '').toUpperCase(),
    swift: String(t.swift || '').replace(/\s+/g, '').toUpperCase(),
  };
  if (clean.iban && !/^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(clean.iban)) return fail(env, 'رقم IBAN شكله غلط', 400);
  if (clean.swift && !/^[A-Z0-9]{8}([A-Z0-9]{3})?$/.test(clean.swift)) return fail(env, 'كود SWIFT لازم يكون 8 أو 11 حرف/رقم', 400);
  if (clean.enabled && (!clean.iban || !clean.beneficiary)) return fail(env, 'عشان تشغّله لازم تكتب اسم المستفيد ورقم IBAN', 400);

  await env.DB.prepare(
    `INSERT INTO platform_settings (key, value, updated_by, updated_at) VALUES (?,?,?,datetime('now'))
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at`
  ).bind(BANK_KEY, JSON.stringify(clean), superAdmin?.admin_id || null).run();
  await audit(env, {
    office_id: null, user_id: null, entity_id: null,
    action: 'bank_settings_update', entity: 'payment_settings', request,
    metadata: { by: superAdmin?.admin_id, enabled: clean.enabled, iban_last4: clean.iban.slice(-4) },
  });
  return ok(env, { bank_transfer: clean, live: await loadBankTransfer(env) });
}

// ============================================================
// 2) إنشاء طلب دفع (Office)
// ============================================================
async function createRequest({ request, env, authUser, officeId }) {
  const b = await safeJson(request);
  if (!b) return fail(env, 'JSON غلط', 400);

  const plan = b.plan;
  const method = b.method;
  const period = b.period == null || b.period === '' ? 'monthly' : b.period;
  if (!PERIODS[period]) return fail(env, 'مدة الاشتراك غلط', 400);

  const plans = await loadPlans(env);
  const validPlans = Object.keys(plans);
  if (!validPlans.includes(plan)) {
    return fail(env, 'الباقة غلط', 400);
  }
  const isBank = method === 'bank_transfer';
  if (!['vodafone_cash', 'instapay', 'bank_transfer'].includes(method)) {
    return fail(env, 'طريقة الدفع غلط', 400);
  }
  if (isBank && !(await loadBankTransfer(env)).enabled) {
    return fail(env, 'التحويل البنكي مش متاح حالياً', 400);
  }

  const senderPhone = (b.sender_phone || '').trim();
  const transferRef = (b.transfer_ref || '').trim();
  if (isBank) {
    // التحويل البنكي: رقم العملية هو اللي بنطابق بيه في كشف الحساب، والموبايل اختياري
    if (!isStr(transferRef, 100)) return fail(env, 'اكتب رقم العملية (المرجع) من إيصال التحويل', 400);
    if (senderPhone && !isStr(senderPhone, 20)) return fail(env, 'رقم الجوال طويل', 400);
  } else if (!isStr(senderPhone, 20)) {
    return fail(env, 'اكتب رقم اللي حوّل', 400);
  }

  const currency = isBank ? 'SAR' : 'EGP';
  const amount = planAmount(plan, period, currency, plans);

  // نتأكد مفيش طلب pending لنفس المكتب
  const existing = await env.DB.prepare(
    `SELECT id FROM payment_requests WHERE office_id = ? AND status = 'pending'`
  ).bind(officeId).first();
  if (existing) {
    return fail(env, 'عندك طلب دفع قيد المراجعة بالفعل', 409);
  }

  const r = await env.DB.prepare(
    `INSERT INTO payment_requests
      (office_id, user_id, plan, period, amount_egp, currency, method, sender_phone, sender_name, transfer_ref, receipt_url, notes)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`
  ).bind(
    officeId,
    authUser.user_id,
    plan,
    period,
    amount,
    currency,
    method,
    senderPhone || null,
    b.sender_name || null,
    transferRef || null,
    b.receipt_url || null,
    b.notes || null
  ).run();

  await audit(env, {
    office_id: officeId, user_id: authUser.user_id,
    action: 'create', entity: 'payment_request',
    entity_id: r.meta.last_row_id, metadata: { plan, period, method, amount, currency }, request,
  });

  // تنبيه لصاحب النظام (تليجرام + تاب التنبيهات) عشان يراجع التحويل على طول
  try {
    const o = await env.DB.prepare('SELECT name, name_ar FROM offices WHERE id = ?').bind(officeId).first();
    await alertOwner(env, {
      key: `payreq:${r.meta.last_row_id}`, force: true,
      title: `💳 طلب دفع جديد — ${o?.name_ar || o?.name || 'مكتب #' + officeId}`,
      body: `الباقة ${plans[plan].name} (${PERIODS[period].label}) · ${amount} ${isBank ? 'ر.س' : 'ج'} · ${METHOD_LABELS[method]} ${isBank ? '(مرجع ' + transferRef + ')' : 'من ' + senderPhone}
راجعه من لوحة الإدارة ← طلبات الدفع`,
    });
  } catch (e) { console.warn('payreq alert failed', e.message); }

  return ok(env, { id: r.meta.last_row_id, status: 'pending', plan, period, amount, currency }, 201);
}

// ============================================================
// 3) طلباتي (Office)
// ============================================================
async function myRequests({ env, officeId }) {
  const { results } = await env.DB.prepare(
    `SELECT id, plan, period, amount_egp, currency, method, status, created_at, reviewed_at, rejection_reason
     FROM payment_requests WHERE office_id = ? ORDER BY id DESC LIMIT 20`
  ).bind(officeId).all();

  return ok(env, results || []);
}

// ============================================================
// 4) كل الطلبات (Superadmin)
// ============================================================
async function listRequests({ env, url }) {
  const status = url.searchParams.get('status') || 'pending';

  let q = `SELECT pr.*, o.name as office_name, o.name_ar as office_name_ar
           FROM payment_requests pr
           LEFT JOIN offices o ON o.id = pr.office_id`;
  const binds = [];

  if (status !== 'all') {
    q += ` WHERE pr.status = ?`;
    binds.push(status);
  }

  q += ` ORDER BY pr.created_at DESC LIMIT 100`;

  const { results } = await env.DB.prepare(q).bind(...binds).all();
  return ok(env, results || []);
}

// ============================================================
// 5) طلب واحد (Superadmin)
// ============================================================
async function getRequest({ env, params }) {
  const id = toInt(params[0]);
  if (!id) return fail(env, 'id غلط', 400);

  const r = await env.DB.prepare(
    `SELECT pr.*, o.name as office_name, o.name_ar as office_name_ar
     FROM payment_requests pr
     LEFT JOIN offices o ON o.id = pr.office_id
     WHERE pr.id = ?`
  ).bind(id).first();

  if (!r) return fail(env, 'الطلب مش موجود', 404);
  return ok(env, r);
}

// ============================================================
// 6) الموافقة (Superadmin)
// ============================================================
async function approveRequest({ request, env, params, superAdmin }) {
  const id = toInt(params[0]);
  if (!id) return fail(env, 'id غلط', 400);

  const pr = await env.DB.prepare(
    `SELECT * FROM payment_requests WHERE id = ? AND status = 'pending'`
  ).bind(id).first();
  if (!pr) return fail(env, 'الطلب مش موجود أو اتعالج بالفعل', 404);

  const b = await safeJson(request).catch(() => ({}));
  // المدة: اللي السوبر أدمن كتبه، وإلا حسب نوع الطلب (شهري 30 يوم، سنوي 365)
  const days = Number(b?.days) || PERIODS[pr.period]?.days || 30;

  // 1) نحجز الطلب (لو اتقبل من تابين في نفس الوقت، واحد بس يعدّي)
  const claim = await env.DB.prepare(
    `UPDATE payment_requests
     SET status = 'approved', reviewed_by = ?, reviewed_at = datetime('now')
     WHERE id = ? AND status = 'pending'`
  ).bind(superAdmin.admin_id, id).run();
  if (!claim?.meta?.changes) return fail(env, 'الطلب اتعالج بالفعل', 409);

  // 2) الاشتراك + المكتب + السجل + إشعار العميل (services/subscription-control.js)
  //    المدة بتبدأ من النهارده، أو من نهاية اشتراكه المدفوع الحالي لو لسه شغال (التجديد مش بيضيّع أيام)
  let res;
  try {
    res = await activatePlan(env, {
      officeId: pr.office_id, plan: pr.plan, days, period: b?.days ? null : pr.period, by: superAdmin.admin_id,
      reason: `دفع يدوي - طلب #${pr.id}`,
      payment: { amount: pr.amount_egp, method: pr.method, ref: String(pr.id) },
    });
  } catch (e) {
    // رجّع الطلب «قيد المراجعة» عشان يتعالج تاني
    await env.DB.prepare(`UPDATE payment_requests SET status = 'pending', reviewed_by = NULL, reviewed_at = NULL WHERE id = ?`).bind(id).run();
    return fail(env, e.message, 400);
  }
  const expiresAt = res.expires_at;
  const isLifetime = res.lifetime;

  await audit(env, {
    office_id: pr.office_id, action: 'approve_payment',
    entity: 'payment_request', entity_id: id, request,
    metadata: { by: superAdmin.admin_id, plan: pr.plan, days: isLifetime ? 'lifetime' : days, expires_at: expiresAt },
  });

  return ok(env, { approved: true, expires_at: expiresAt, is_lifetime: isLifetime });
}

// ============================================================
// العميل بيلغي طلبه المعلّق: صاحب الطلب أو مدير المكتب بس
// ============================================================
async function cancelMyRequest({ request, env, authUser, officeId }) {
  const pr = await env.DB.prepare(`SELECT id, user_id FROM payment_requests WHERE office_id = ? AND status = 'pending'`).bind(officeId).first();
  if (!pr) return fail(env, 'مفيش طلب قيد المراجعة', 404);
  if (pr.user_id !== authUser.user_id && authUser.role !== 'admin') return fail(env, 'الطلب ده يلغيه اللي بعته أو مدير المكتب', 403);
  const r = await env.DB.prepare(`UPDATE payment_requests SET status = 'cancelled', reviewed_at = datetime('now') WHERE id = ? AND status = 'pending'`).bind(pr.id).run();
  if (!r?.meta?.changes) return fail(env, 'الطلب اتراجع بالفعل', 409);
  await audit(env, { office_id: officeId, user_id: authUser.user_id, action: 'cancel', entity: 'payment_request', entity_id: pr.id, request });
  return ok(env, { cancelled: true, id: pr.id });
}

// ============================================================
// 7) الرفض (Superadmin)
// ============================================================
async function rejectRequest({ request, env, params, superAdmin }) {
  const id = toInt(params[0]);
  if (!id) return fail(env, 'id غلط', 400);

  const b = await safeJson(request).catch(() => ({}));
  const reason = (b?.reason || '').trim() || 'مرفوض بدون سبب';

  const pr = await env.DB.prepare(
    `SELECT * FROM payment_requests WHERE id = ? AND status = 'pending'`
  ).bind(id).first();
  if (!pr) return fail(env, 'الطلب مش موجود أو اتعالج بالفعل', 404);

  await env.DB.prepare(
    `UPDATE payment_requests
     SET status = 'rejected', reviewed_by = ?, reviewed_at = datetime('now'), rejection_reason = ?
     WHERE id = ?`
  ).bind(superAdmin.admin_id, reason, id).run();

  await audit(env, {
    office_id: pr.office_id, action: 'reject_payment',
    entity: 'payment_request', entity_id: id, request,
    metadata: { by: superAdmin.admin_id, reason },
  });

  // العميل يعرف إن طلبه اترفض وليه (جوه التطبيق + على موبايله)
  await notifyOffice(env, pr.office_id, {
    title: '⚠️ طلب الدفع محتاج مراجعة منك',
    body: `مقدرناش نأكد التحويل (${PLAN_LABELS[pr.plan] || pr.plan}): ${reason}
راجع البيانات وابعت الطلب تاني من صفحة «الاشتراك»، أو كلّمنا واتساب.`,
  });

  return ok(env, { rejected: true });
}
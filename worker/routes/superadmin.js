// worker/routes/superadmin.js
// لوحة مسؤول المنصة

import { ok, fail } from '../lib/response.js';
import { hashPassword, verifyPassword } from '../lib/crypto.js';
import { signJWT } from '../lib/jwt.js';
import { checkRateLimit } from '../lib/rate-limit.js';
import { routes as chatRoutes } from './sa-chat.js';
import { routes as leadRoutes } from './sa-leads.js';
import { routes as notifyRoutes } from './sa-notify.js';
import { routes as sa2faRoutes, saSecondStepTicket, checkSaSecondStep } from './sa-2fa.js';
import { audit } from '../lib/audit.js';
import { isValidEmail, isStr, toInt, safeJson } from '../lib/validation.js';
import { getSubscription } from '../middleware/feature-gate.js';
import { activatePlan, extendTrial, setEndDate, suspendOffice, resumeOffice, isLifetime } from '../services/subscription-control.js';
import { providersHealth } from '../services/llm.js';
import { alertOwner, recentAlerts, channels, linkTelegram } from '../lib/monitor.js';
import { loadSuperAdmin, forgetSuperAdmin, officeScope, canSeeOffice, maskContact, SA_PERMISSIONS } from '../lib/sa-permissions.js';
import { clearAccessCache } from '../lib/permissions.js';
import { revokeTokensBefore, passwordVersion } from '../lib/auth.js';

// 🚨 التنبيهات: القنوات المتظبطة + آخر التنبيهات
async function listAlerts({ env }) {
  return ok(env, { channels: channels(env), alerts: await recentAlerts(env) });
}
// تنبيه تجريبي عشان صاحب النظام يتأكد إن القناة واصلة
async function testAlert({ env }) {
  const ch = channels(env);
  if (!ch.telegram && !ch.ntfy) return fail(env, 'مفيش قناة تنبيهات متظبطة — حط TELEGRAM_BOT_TOKEN (أو NTFY_TOPIC)', 400);
  // أول مرة: نعرف رقم محادثة تليجرام لوحدنا من آخر رسالة اتبعتت للبوت
  if (ch.telegram) {
    const link = await linkTelegram(env);
    if (!link.ok && !ch.ntfy) return fail(env, 'تليجرام: ' + link.error, 400);
  }
  const r = await alertOwner(env, { key: 'test', title: 'تنبيه تجريبي ✅', body: 'لو الرسالة دي وصلتك يبقى التنبيهات شغالة.', force: true });
  if (!r.sent?.length) return fail(env, 'التنبيه مااتبعتش: ' + (r.failed || []).join(' · '), 502);
  return ok(env, r);
}

// ============================================================
// AI: فحص المزودين + إعادة فهرسة المواد القانونية في Vectorize
// ============================================================
async function aiHealth({ env, request }) {
  // ?refresh=0 → فحص النماذج الحالية من غير إعادة اكتشاف (أسرع، وأخف على حصص المزودين)
  const refresh = new URL(request.url).searchParams.get('refresh') !== '0';
  const providers = await providersHealth(env, { refresh });
  let vectorize = null;
  try {
    const d = await env.VECTORIZE.describe();
    vectorize = { dimensions: d.dimensions ?? d.config?.dimensions, count: d.vectorCount ?? d.vectorsCount ?? null };
  } catch (e) {
    vectorize = { error: e.message };
  }
  const articles = await env.DB.prepare(`SELECT COUNT(*) AS c FROM law_articles`).first();
  return ok(env, {
    providers,
    vectorize,
    law_articles: articles?.c || 0,
    tavily: String(env.TAVILY_API_KEY || '').trim().length >= 20,
  });
}

// بيفهرس دفعة واحدة كل مرة (افتراضي 25 مادة) عشان يفضل جوه حدود الخطة المجانية للـ Worker.
// الواجهة بتنادي الـ endpoint ده مرة ورا مرة لحد ما done = true.
async function reindexLaws({ request, env }) {
  const b = (await safeJson(request)) || {};
  const after = Math.max(0, toInt(b.after_id) || 0);
  const limit = Math.min(50, Math.max(5, toInt(b.limit) || 25));
  // country (اختياري): فهرسة مواد دولة واحدة بس (مثلاً الأنظمة السعودية الجديدة من غير ما نعيد المصري)
  const country = ['EG', 'SA'].includes(b.country) ? b.country : null;

  const { results } = await env.DB.prepare(
    `SELECT id, law_name, article_number, article_text, country FROM law_articles
     WHERE id > ? ${country ? 'AND country = ?' : ''} ORDER BY id ASC LIMIT ?`
  ).bind(...(country ? [after, country, limit] : [after, limit])).all();

  if (!results?.length) return ok(env, { done: true, indexed: 0, last_id: after });

  const texts = results.map(a => `${a.law_name} - ${a.article_number}: ${a.article_text}`.slice(0, 2000));
  let emb;
  try {
    emb = await env.AI.run('@cf/baai/bge-m3', { text: texts });
  } catch (e) {
    return fail(env, 'فشل توليد الـ embeddings (ممكن الحصة المجانية اليومية خلصت — كمل بكرة): ' + e.message, 503);
  }

  const vectors = results.map((a, i) => ({
    id: String(a.id),
    values: emb.data[i],
    metadata: { law_name: String(a.law_name || '').slice(0, 200), article_number: String(a.article_number || '').slice(0, 100), country: a.country || 'EG' },
  }));
  await env.VECTORIZE.upsert(vectors);

  // التقدّم بالـ id مش بـ COUNT(*): العدّ كان بيقرا الجدول كله (~20 ألف صف) مع كل دفعة
  // → فهرسة 13 ألف مادة قرت 10 مليون صف من D1 في يوم واحد (الحد المجاني 5 مليون).
  // MAX(id) بيتقري من الفهرس في صف واحد.
  const max = await env.DB.prepare(`SELECT MAX(id) AS m FROM law_articles`).first();
  const lastId = results[results.length - 1].id;

  return ok(env, {
    done: results.length < limit,
    indexed: results.length,
    last_id: lastId,
    progress: lastId,
    total: max?.m || lastId,
  });
}

export const publicRoutes = [
  { method: 'POST', path: '/api/superadmin/setup', handler: setup },
  { method: 'POST', path: '/api/superadmin/login', handler: login },
  { method: 'POST', path: '/api/superadmin/login/2fa', handler: loginSecondStep },
];

// ============================================================
// 📈 نظرة عامة: تسجيلات آخر 30 يوم + اللي محتاج متابعة (تجارب بتخلص واشتراكات قربت تنتهي)
// ============================================================
async function getInsights({ env, superAdmin }) {
  const scope = officeScope(superAdmin);
  const [signups, trials, renewals, conv, newOffices] = await Promise.all([
    env.DB.prepare(`SELECT date(o.created_at) AS d, COUNT(*) AS n FROM offices o WHERE o.created_at >= date('now','-29 days') ${scope.sql} GROUP BY d ORDER BY d`).bind(...scope.binds).all(),
    env.DB.prepare(
      `SELECT o.id, COALESCE(o.name_ar, o.name) AS name, s.trial_ends_at AS ends_at
       FROM offices o JOIN subscriptions s ON s.office_id = o.id
       WHERE s.status = 'trial' AND datetime(s.trial_ends_at) BETWEEN datetime('now') AND datetime('now','+3 days') ${scope.sql}
       ORDER BY s.trial_ends_at ASC LIMIT 8`).bind(...scope.binds).all(),
    env.DB.prepare(
      `SELECT o.id, COALESCE(o.name_ar, o.name) AS name, s.plan, s.expires_at AS ends_at
       FROM offices o JOIN subscriptions s ON s.office_id = o.id
       WHERE s.status = 'active' AND s.plan NOT LIKE 'lifetime_%' AND datetime(s.expires_at) BETWEEN datetime('now') AND datetime('now','+7 days') ${scope.sql}
       ORDER BY s.expires_at ASC LIMIT 8`).bind(...scope.binds).all(),
    env.DB.prepare(
      `SELECT COUNT(*) AS c FROM offices o JOIN subscriptions s ON s.office_id = o.id
       WHERE o.created_at >= date('now','-29 days') AND s.status = 'active' ${scope.sql}`).bind(...scope.binds).first(),
    env.DB.prepare(`SELECT COUNT(*) AS c FROM offices o WHERE o.created_at >= date('now','-29 days') ${scope.sql}`).bind(...scope.binds).first(),
  ]);
  return ok(env, {
    signups: signups.results || [],
    trials_ending: trials.results || [],
    renewals_due: renewals.results || [],
    new_30d: newOffices?.c || 0,
    converted_30d: conv?.c || 0,
  });
}

// ============================================================
// 🧾 سجل العمليات: مين عمل إيه (تغيير باقة، إيقاف، موافقة دفع، حذف، تغيير كلمة سر…) — للمالك بس
// ============================================================
const AUDIT_ACTIONS = [
  'approve_payment', 'reject_payment', 'delete_office', 'password_reset_by_super', 'plan_change', 'status_change',
  'trial_extend', 'sa_login', 'sa_staff_create', 'sa_staff_update', 'sa_assign', 'sa_unassign', 'sa_reassign', 'broadcast', 'plan_price_update', 'leads_import', 'leads_assign', 'leads_undo', 'leads_delete', 'notify_settings_update',
  'password_request_dismissed', 'bank_settings_update',
];
async function listAudit({ env, url }) {
  const limit = Math.min(200, Math.max(10, toInt(url.searchParams.get('limit')) || 100));
  const action = url.searchParams.get('action') || '';
  const marks = AUDIT_ACTIONS.map(() => '?').join(',');
  const where = [`(a.action IN (${marks}) OR a.action LIKE 'subscription\\_%' ESCAPE '\\')`];
  const binds = [...AUDIT_ACTIONS];
  if (action) { where.push(action === 'subscription' ? `a.action LIKE 'subscription\\_%' ESCAPE '\\'` : 'a.action = ?'); if (action !== 'subscription') binds.push(action); }
  const { results } = await env.DB.prepare(
    `SELECT a.id, a.action, a.entity, a.entity_id, a.office_id, a.metadata, a.ip, a.created_at,
            COALESCE(sa.full_name, sa.email) AS admin_name,
            COALESCE(o.name_ar, o.name) AS office_name
     FROM audit_log a
     LEFT JOIN super_admins sa ON sa.id = CASE WHEN a.action = 'sa_login' THEN a.entity_id
                                               ELSE COALESCE(json_extract(a.metadata, '$.by'), a.user_id) END
     LEFT JOIN offices o ON o.id = COALESCE(a.office_id, CASE WHEN a.entity = 'office' THEN a.entity_id END)
     WHERE ${where.join(' AND ')}
     ORDER BY a.id DESC LIMIT ?`
  ).bind(...binds, limit).all();
  return ok(env, (results || []).map(r => {
    let meta = null;
    try { meta = r.metadata ? JSON.parse(r.metadata) : null; } catch {}
    return { ...r, metadata: meta };
  }));
}

// ============================================================
// 👥 بحث في مستخدمين كل المكاتب (بالاسم/الإيميل/التليفون) — للمساعدة السريعة في كلمات السر
// ============================================================
async function searchUsers({ env, url, superAdmin }) {
  const q = (url.searchParams.get('q') || '').trim();
  if (q.length < 2) return ok(env, []);
  const scope = officeScope(superAdmin);
  const like = `%${q.replace(/[%_]/g, '')}%`;
  const { results } = await env.DB.prepare(
    `SELECT u.id, u.full_name, u.email, u.phone, u.role, u.office_id, u.last_login_at,
            COALESCE(o.name_ar, o.name) AS office_name
     FROM users u JOIN offices o ON o.id = u.office_id
     WHERE (u.full_name LIKE ? OR u.email LIKE ? OR u.phone LIKE ?) ${scope.sql}
     ORDER BY u.last_login_at DESC LIMIT 30`
  ).bind(like, like, like, ...scope.binds).all().catch(() => ({ results: [] }));
  return ok(env, results || []);
}

// ============================================================
// 💰 تقرير الإيرادات: الدفعات المقبولة (طلبات الدفع) بالشهر والباقة وطريقة الدفع، لكل عملة لوحدها
// ============================================================
async function getRevenue({ env, url }) {
  const months = Math.min(24, Math.max(1, toInt(url.searchParams.get('months')) || 12));
  const since = new Date(); since.setUTCDate(1); since.setUTCMonth(since.getUTCMonth() - (months - 1));
  const from = since.toISOString().slice(0, 10);
  const base = `FROM payment_requests WHERE status = 'approved' AND date(COALESCE(reviewed_at, created_at)) >= ?`;
  const [byMonth, byPlan, byMethod, recent] = await Promise.all([
    env.DB.prepare(`SELECT strftime('%Y-%m', COALESCE(reviewed_at, created_at)) AS m, COALESCE(currency,'EGP') AS cur, COUNT(*) AS n, SUM(amount_egp) AS total ${base} GROUP BY m, cur ORDER BY m`).bind(from).all(),
    env.DB.prepare(`SELECT plan, COALESCE(period,'monthly') AS period, COALESCE(currency,'EGP') AS cur, COUNT(*) AS n, SUM(amount_egp) AS total ${base} GROUP BY plan, period, cur ORDER BY total DESC`).bind(from).all(),
    env.DB.prepare(`SELECT method, COALESCE(currency,'EGP') AS cur, COUNT(*) AS n, SUM(amount_egp) AS total ${base} GROUP BY method, cur ORDER BY total DESC`).bind(from).all(),
    env.DB.prepare(
      `SELECT pr.id, pr.office_id, pr.plan, COALESCE(pr.period,'monthly') AS period, pr.amount_egp AS amount, COALESCE(pr.currency,'EGP') AS cur, pr.method,
              COALESCE(pr.reviewed_at, pr.created_at) AS paid_at, COALESCE(o.name_ar, o.name) AS office_name
       FROM payment_requests pr LEFT JOIN offices o ON o.id = pr.office_id
       WHERE pr.status = 'approved' AND date(COALESCE(pr.reviewed_at, pr.created_at)) >= ?
       ORDER BY COALESCE(pr.reviewed_at, pr.created_at) DESC LIMIT 500`).bind(from).all(),
  ]);
  const r = (x) => (x.results || []).map(row => ({ ...row, total: Math.round((row.total || 0) * 100) / 100 }));
  return ok(env, { months, from, by_month: r(byMonth), by_plan: r(byPlan), by_method: r(byMethod), payments: recent.results || [] });
}

// ============================================================
// 📣 رسالة جماعية للمكاتب (إشعار جوه التطبيق لكل مستخدمي المكتب) — للمالك بس
// preview: true بيرجّع عدد المكاتب المستهدفة من غير ما يبعت
// ============================================================
async function broadcast({ request, env, superAdmin }) {
  const b = await safeJson(request);
  if (!b) return fail(env, 'JSON غلط', 400);
  const title = String(b.title || '').trim().slice(0, 80);
  const body = String(b.body || '').trim().slice(0, 500);
  const link = b.link ? String(b.link).trim().slice(0, 200) : null;
  const a = b.audience || {};
  const where = [`COALESCE(o.status, 'active') != 'deleted'`], binds = [];
  if (a.sub_status) { where.push('s.status = ?'); binds.push(String(a.sub_status)); }
  if (a.plan) { where.push('s.plan = ?'); binds.push(String(a.plan)); }
  if (a.country) { where.push(`COALESCE(os.country, 'EG') = ?`); binds.push(String(a.country).toUpperCase().slice(0, 2)); }
  const from = `FROM offices o LEFT JOIN subscriptions s ON s.office_id = o.id LEFT JOIN office_settings os ON os.office_id = o.id WHERE ${where.join(' AND ')}`;
  const cnt = await env.DB.prepare(`SELECT COUNT(*) AS c ${from}`).bind(...binds).first();
  const count = cnt?.c || 0;
  if (b.preview) return ok(env, { count });
  if (!title) return fail(env, 'اكتب عنوان الرسالة', 400);
  if (!count) return fail(env, 'مفيش مكاتب مطابقة للفئة دي', 400);
  if (link && !/^(#\/|\/|https:\/\/)/.test(link)) return fail(env, 'الرابط لازم يبدأ بـ # أو / أو https://', 400);
  await env.DB.prepare(
    `INSERT INTO notifications (office_id, user_id, type, title, body, link, icon, priority)
     SELECT o.id, NULL, 'system', ?, ?, ?, '📣', 'normal' ${from}`
  ).bind(title, body || null, link, ...binds).run();
  await audit(env, {
    action: 'broadcast', entity: 'super_admin', entity_id: superAdmin.admin_id, request,
    metadata: { by: superAdmin.admin_id, title, count, audience: a },
  });
  return ok(env, { sent: count });
}

// ============================================================
// 💲 الباقات والأسعار — مصدر الأسعار الوحيد هو جدول plan_features (صفحة الباقات، الدفع، تنبيهات طلبات الدفع، الإيراد الشهري). للمالك بس.
// الطلبات المعلّقة بتحتفظ بالمبلغ اللي اتحسب وقت إنشائها.
// ============================================================
const PRICED_PLANS = ['starter', 'pro', 'plus'];
async function listPlanPrices({ env }) {
  const { results } = await env.DB.prepare(
    `SELECT plan, display_name, price_egp, price_egp_year, price_sar, price_sar_year, is_active
     FROM plan_features WHERE plan IN ('starter','pro','plus') ORDER BY sort_order`
  ).all();
  return ok(env, results || []);
}

async function updatePlanPrices({ request, env, params, superAdmin }) {
  const plan = params[0];
  if (!PRICED_PLANS.includes(plan)) return fail(env, 'الباقة دي مش قابلة لتعديل السعر', 400);
  const b = await safeJson(request);
  if (!b) return fail(env, 'JSON غلط', 400);
  const f = {};
  for (const k of ['price_egp', 'price_egp_year', 'price_sar', 'price_sar_year']) {
    const n = Number(b[k]);
    if (!Number.isInteger(n) || n < 1 || n > 1000000) return fail(env, 'كل الأسعار لازم تكون أرقام صحيحة موجبة', 400);
    f[k] = n;
  }
  if (f.price_egp_year < f.price_egp || f.price_egp_year > f.price_egp * 12) return fail(env, 'السعر السنوي (جنيه) لازم يكون بين سعر شهر وسعر 12 شهر', 400);
  if (f.price_sar_year < f.price_sar || f.price_sar_year > f.price_sar * 12) return fail(env, 'السعر السنوي (ريال) لازم يكون بين سعر شهر وسعر 12 شهر', 400);
  const old = await env.DB.prepare('SELECT price_egp, price_egp_year, price_sar, price_sar_year FROM plan_features WHERE plan = ?').bind(plan).first();
  if (!old) return fail(env, 'الباقة مش موجودة', 404);
  await env.DB.prepare(
    'UPDATE plan_features SET price_egp = ?, price_egp_year = ?, price_sar = ?, price_sar_year = ? WHERE plan = ?'
  ).bind(f.price_egp, f.price_egp_year, f.price_sar, f.price_sar_year, plan).run();
  await audit(env, {
    action: 'plan_price_update', entity: 'plan', entity_id: null, request,
    metadata: { by: superAdmin.admin_id, plan, from: old, to: f },
  });
  return ok(env, { plan, ...f });
}

export const protectedRoutes = [
  { method: 'GET',    path: '/api/superadmin/me',                                handler: me },
  { method: 'POST',   path: '/api/superadmin/me/password',                       handler: changeMyPassword },
  { method: 'GET',    path: '/api/superadmin/stats',                             handler: getStats },
  { method: 'GET',    path: '/api/superadmin/revenue',                           handler: getRevenue },
  { method: 'GET',    path: '/api/superadmin/plans',                             handler: listPlanPrices },
  { method: 'PUT',    path: /^\/api\/superadmin\/plans\/([a-z_]+)$/,                handler: updatePlanPrices },
  { method: 'POST',   path: '/api/superadmin/broadcast',                         handler: broadcast },
  { method: 'GET',    path: '/api/superadmin/insights',                          handler: getInsights },
  { method: 'GET',    path: '/api/superadmin/audit',                             handler: listAudit },
  { method: 'GET',    path: '/api/superadmin/users',                             handler: searchUsers },
  { method: 'GET',    path: '/api/superadmin/offices',                           handler: listOffices },
  { method: 'GET',    path: /^\/api\/superadmin\/offices\/(\d+)$/,               handler: getOffice },
  { method: 'PATCH',  path: /^\/api\/superadmin\/offices\/(\d+)$/,               handler: updateOffice },
  { method: 'DELETE', path: /^\/api\/superadmin\/offices\/(\d+)$/,               handler: deleteOffice },
  { method: 'POST',   path: /^\/api\/superadmin\/offices\/(\d+)\/change-plan$/,  handler: changePlan },
  { method: 'GET',    path: /^\/api\/superadmin\/offices\/(\d+)\/users$/,        handler: getOfficeUsers },
  { method: 'PATCH',  path: /^\/api\/superadmin\/users\/(\d+)\/reset-password$/, handler: resetUserPassword },
  { method: 'POST',   path: /^\/api\/superadmin\/users\/(\d+)\/support$/,       handler: supportAction },
  { method: 'GET',    path: '/api/superadmin/password-requests',                 handler: listPasswordRequests },
  { method: 'POST',   path: /^\/api\/superadmin\/password-requests\/(\d+)\/dismiss$/, handler: dismissPasswordRequest },
  // ✅ أدوات الذكاء الاصطناعي
  { method: 'GET',    path: '/api/superadmin/ai/health',                         handler: aiHealth },
  { method: 'GET',    path: '/api/superadmin/alerts',                            handler: listAlerts },
  { method: 'POST',   path: '/api/superadmin/alerts/test',                       handler: testAlert },
  { method: 'POST',   path: '/api/superadmin/ai/reindex-laws',                   handler: reindexLaws },
  ...notifyRoutes, // 🔔 إشعارات الفريق وإعدادات التنبيهات (sa-notify.js)
  ...leadRoutes, // 📥 العملاء المحتملين (sa-leads.js)
  ...chatRoutes, // 💬 شات فريق الإدارة (sa-chat.js)
  ...sa2faRoutes, // 🔐 التحقق بخطوتين لحسابي في اللوحة (sa-2fa.js)
];

// ============================================================
// Setup / Login
// ============================================================
async function setup({ request, env }) {
  if (request.headers.get('x-setup-key') !== env.SETUP_KEY) {
    return fail(env, 'setup key غلط', 403);
  }
  const count = await env.DB.prepare(`SELECT COUNT(*) as c FROM super_admins`).first();
  if ((count?.c || 0) > 0) return fail(env, 'setup مقفول', 403);

  const b = await safeJson(request);
  if (!b) return fail(env, 'JSON غلط', 400);
  if (!isValidEmail(b.email)) return fail(env, 'صيغة الإيميل غلط', 400);
  if (!isStr(b.password, 200) || b.password.length < 8) {
    return fail(env, 'كلمة السر قصيرة', 400);
  }

  const { hash, salt } = await hashPassword(b.password);
  const r = await env.DB.prepare(
    `INSERT INTO super_admins (email, password_hash, salt, full_name) VALUES (?,?,?,?)`
  ).bind(b.email, hash, salt, b.full_name || null).run();

  await audit(env, {
    action: 'super_admin_setup', entity: 'super_admin',
    entity_id: r.meta.last_row_id, request,
  });
  return ok(env, { id: r.meta.last_row_id }, 201);
}

async function login({ request, env }) {
  const ip = request.headers.get('cf-connecting-ip') || 'unknown';
  if (!(await checkRateLimit(env, `sa_login:${ip}`, 10, 60))) {
    return fail(env, 'حاول تاني بعد دقيقة', 429);
  }

  const b = await safeJson(request);
  if (!b) return fail(env, 'JSON غلط', 400);

  const sa = await env.DB.prepare(`SELECT * FROM super_admins WHERE email = ?`).bind(b.email).first();
  if (!sa || !(await verifyPassword(b.password || '', sa.password_hash, sa.salt))) {
    return fail(env, 'بيانات الدخول غلط', 401);
  }
  if (sa.active === 0) return fail(env, 'الحساب موقوف', 403);
  // التحقق بخطوتين (لو العضو مفعّله): الباسورد صح، ولسه محتاجين الكود
  const ticket = await saSecondStepTicket(env, sa);
  if (ticket) return ok(env, { need_2fa: true, ticket });
  return issueSaLogin(env, sa, request);
}

async function loginSecondStep({ request, env }) {
  const r = await checkSaSecondStep(request, env);
  if (r.error) return r.error;
  return issueSaLogin(env, r.sa, request);
}

async function issueSaLogin(env, sa, request) {
  const token = await signJWT({ super: true, admin_id: sa.id, name: sa.full_name, pv: passwordVersion(sa.salt) }, env.JWT_SECRET);
  await env.DB.prepare(`UPDATE super_admins SET last_login_at = datetime('now') WHERE id = ?`)
    .bind(sa.id).run();
  forgetSuperAdmin(sa.id);
  const who = await loadSuperAdmin(env, { admin_id: sa.id });
  await audit(env, { action: 'sa_login', entity: 'super_admin', entity_id: sa.id, request });

  return ok(env, { token, name: sa.full_name, role: who?.role, permissions: who?.perms || [] });
}

// ============================================================
// تغيير كلمة سر حسابي (أي حد في فريق الإدارة، لنفسه بس، بكلمة السر الحالية)
// بعدها كل الأجهزة التانية بتخرج، والجهاز ده بياخد توكن جديد
// ============================================================
async function changeMyPassword({ request, env, superAdmin }) {
  const id = superAdmin.admin_id;
  if (!(await checkRateLimit(env, `sa_pw:${id}`, 5, 600))) return fail(env, 'محاولات كتير، جرّب بعد 10 دقايق', 429);
  const b = await safeJson(request);
  if (!b || !isStr(b.current_password, 200) || !isStr(b.new_password, 200)) return fail(env, 'اكتب كلمة السر الحالية والجديدة', 400);
  if (b.new_password.length < 8) return fail(env, 'كلمة السر الجديدة لازم 8 حروف على الأقل', 400);
  if (b.new_password === b.current_password) return fail(env, 'كلمة السر الجديدة لازم تختلف عن الحالية', 400);
  const sa = await env.DB.prepare('SELECT id, full_name, password_hash, salt, active FROM super_admins WHERE id = ?').bind(id).first();
  if (!sa || sa.active === 0) return fail(env, 'الحساب مش موجود', 404);
  if (!(await verifyPassword(b.current_password, sa.password_hash, sa.salt))) return fail(env, 'كلمة السر الحالية غلط', 400);
  const { hash, salt } = await hashPassword(b.new_password);
  await env.DB.prepare('UPDATE super_admins SET password_hash = ?, salt = ? WHERE id = ?').bind(hash, salt, id).run();
  forgetSuperAdmin(id);
  await audit(env, { action: 'sa_password_change', entity: 'super_admin', entity_id: id, request, metadata: { by: id } });
  const token = await signJWT({ super: true, admin_id: id, name: sa.full_name, pv: passwordVersion(salt) }, env.JWT_SECRET);
  return ok(env, { updated: true, token });
}

// الحساب الحالي: دوره وصلاحياته (اللوحة بتبني التابات منها — والسيرفر بيتحقق تاني في كل طلب)
async function me({ env, superAdmin }) {
  return ok(env, {
    id: superAdmin.admin_id, name: superAdmin.name, email: superAdmin.email, job_title: superAdmin.job_title,
    role: superAdmin.role, permissions: superAdmin.perms, catalog: SA_PERMISSIONS,
  });
}

// ============================================================
// Stats
// ============================================================
async function getStats({ env }) {
  const [offices, subs, users, cases, clients] = await Promise.all([
    env.DB.prepare(`SELECT COUNT(*) as c FROM offices`).first(),
    env.DB.prepare(
      `SELECT plan, status, billing_period, COUNT(*) as c FROM subscriptions GROUP BY plan, status, billing_period`
    ).all(),
    env.DB.prepare(`SELECT COUNT(*) as c FROM users`).first(),
    env.DB.prepare(`SELECT COUNT(*) as c FROM cases WHERE deleted_at IS NULL`).first(),
    env.DB.prepare(`SELECT COUNT(*) as c FROM clients WHERE deleted_at IS NULL`).first(),
  ]);

  const byPlan = { free: 0, starter: 0, pro: 0, plus: 0 };
  const byStatus = { trial: 0, active: 0, expired: 0, cancelled: 0 };
  (subs.results || []).forEach(s => {
    byPlan[s.plan] = (byPlan[s.plan] || 0) + s.c;
    byStatus[s.status] = (byStatus[s.status] || 0) + s.c;
  });

  // الإيراد الشهري: الشهري بسعره، والسنوي بسعر السنة ÷ 12، ومدى الحياة مش إيراد متكرر
  const prices = await env.DB.prepare('SELECT plan, price_egp, price_egp_year FROM plan_features').all().catch(() => ({ results: [] }));
  const P = Object.fromEntries((prices.results || []).map(p => [p.plan, p]));
  const fallback = { starter: [199, 1990], pro: [399, 3990], plus: [799, 7990] };
  const monthlyOf = (plan, period) => {
    const m = P[plan]?.price_egp ?? fallback[plan]?.[0] ?? 0;
    const y = P[plan]?.price_egp_year ?? fallback[plan]?.[1] ?? m * 10;
    return period === 'yearly' ? y / 12 : period === 'lifetime' || /^lifetime_/.test(plan) ? 0 : m;
  };
  let mrr = 0;
  const byPeriod = { monthly: 0, yearly: 0, lifetime: 0 };
  (subs.results || []).forEach(s => {
    if (s.status !== 'active') return;
    const period = /^lifetime_/.test(s.plan) ? 'lifetime' : (s.billing_period || 'monthly');
    byPeriod[period] = (byPeriod[period] || 0) + s.c;
    mrr += monthlyOf(s.plan, period) * s.c;
  });
  mrr = Math.round(mrr);

  return ok(env, {
    total_offices: offices?.c || 0,
    total_users: users?.c || 0,
    total_cases: cases?.c || 0,
    total_clients: clients?.c || 0,
    by_plan: byPlan,
    by_status: byStatus,
    mrr_egp: mrr,
    arr_egp: mrr * 12,
    by_period: byPeriod,
  });
}

// ============================================================
// List offices
// ============================================================
async function listOffices({ env, url, superAdmin }) {
  const search = (url.searchParams.get('search') || '').trim();
  const plan = url.searchParams.get('plan');
  const status = url.searchParams.get('status');
  const country = url.searchParams.get('country'); // EG | SA

  let q = `SELECT o.*, COALESCE(os.country, 'EG') AS country,
             (SELECT full_name FROM users u WHERE u.office_id = o.id AND u.role = 'admin' ORDER BY u.id ASC LIMIT 1) as owner_name,
             (SELECT phone FROM users u WHERE u.office_id = o.id AND u.role = 'admin' ORDER BY u.id ASC LIMIT 1) as owner_phone,
             (SELECT email FROM users u WHERE u.office_id = o.id AND u.role = 'admin' ORDER BY u.id ASC LIMIT 1) as owner_email,
             (SELECT COUNT(*) FROM users u WHERE u.office_id = o.id) as users_count,
             (SELECT COUNT(*) FROM cases c WHERE c.office_id = o.id AND c.deleted_at IS NULL) as cases_count,
             (SELECT COUNT(*) FROM clients cl WHERE cl.office_id = o.id AND cl.deleted_at IS NULL) as clients_count,
             s.plan as sub_plan, s.status as sub_status,
             s.trial_ends_at as sub_trial_ends_at, s.expires_at as sub_expires_at,
             ofu.assigned_to, sa.full_name AS assigned_name, ofu.next_followup_at, ofu.last_outcome
           FROM offices o
           LEFT JOIN subscriptions s ON s.office_id = o.id
           LEFT JOIN office_settings os ON os.office_id = o.id
           LEFT JOIN office_followup ofu ON ofu.office_id = o.id
           LEFT JOIN super_admins sa ON sa.id = ofu.assigned_to
           WHERE 1=1`;
  const scope = officeScope(superAdmin);
  q += scope.sql;
  const binds = [...scope.binds];

  if (search) {
    q += ` AND (o.name LIKE ? OR o.name_ar LIKE ?)`;
    binds.push(`%${search}%`, `%${search}%`);
  }
  if (plan)   { q += ` AND s.plan = ?`;   binds.push(plan); }
  if (status) { q += ` AND s.status = ?`; binds.push(status); }
  if (country === 'SA' || country === 'EG') { q += ` AND COALESCE(os.country, 'EG') = ?`; binds.push(country); }

  q += ` ORDER BY o.created_at DESC`;

  const { results } = await env.DB.prepare(q).bind(...binds).all();
  return ok(env, (results || []).map(r => maskContact(superAdmin, r, r.assigned_to)));
}

// ============================================================
// Get office details
// ============================================================
async function getOffice({ env, params, superAdmin }) {
  const id = toInt(params[0]);
  if (!id) return fail(env, 'id غلط', 400);
  if (!(await canSeeOffice(env, superAdmin, id))) return fail(env, 'المكتب مش موجود', 404);

  const office = await env.DB.prepare(
    `SELECT o.*,
            (SELECT full_name FROM users u WHERE u.office_id = o.id AND u.role = 'admin' ORDER BY u.id ASC LIMIT 1) as owner_name,
            (SELECT phone FROM users u WHERE u.office_id = o.id AND u.role = 'admin' ORDER BY u.id ASC LIMIT 1) as owner_phone,
            (SELECT email FROM users u WHERE u.office_id = o.id AND u.role = 'admin' ORDER BY u.id ASC LIMIT 1) as owner_email,
            (SELECT COUNT(*) FROM users u WHERE u.office_id = o.id) as users_count,
            (SELECT COUNT(*) FROM cases c WHERE c.office_id = o.id AND c.deleted_at IS NULL) as cases_count,
            (SELECT COUNT(*) FROM clients cl WHERE cl.office_id = o.id AND cl.deleted_at IS NULL) as clients_count,
            (SELECT COALESCE(country, 'EG') FROM office_settings WHERE office_id = o.id) AS country,
            (SELECT COALESCE(org_type, 'firm') FROM office_settings WHERE office_id = o.id) AS org_type,
            (SELECT sector FROM office_settings WHERE office_id = o.id) AS sector
     FROM offices o WHERE o.id = ?`
  ).bind(id).first();

  if (!office) return fail(env, 'المكتب مش موجود', 404);

  const sub = await getSubscription(env, id);
  const { results: history } = await env.DB.prepare(
    `SELECT * FROM subscription_history WHERE office_id = ? ORDER BY id DESC LIMIT 10`
  ).bind(id).all();

  const fu = await env.DB.prepare('SELECT assigned_to FROM office_followup WHERE office_id = ?').bind(id).first();
  return ok(env, { office: maskContact(superAdmin, office, fu?.assigned_to), subscription: sub, history: history || [] });
}

// ============================================================
// Get office users
// ============================================================
async function getOfficeUsers({ env, params, superAdmin }) {
  const id = toInt(params[0]);
  if (!id) return fail(env, 'id غلط', 400);
  if (!(await canSeeOffice(env, superAdmin, id))) return fail(env, 'المكتب مش موجود', 404);
  const fu = await env.DB.prepare('SELECT assigned_to FROM office_followup WHERE office_id = ?').bind(id).first();

  const { results } = await env.DB.prepare(
    `SELECT id, full_name, email, phone, role, active, created_at, last_login_at,
            failed_logins, locked_until, (totp_enabled_at IS NOT NULL) AS totp_on
     FROM users WHERE office_id = ? ORDER BY role DESC, id ASC`
  ).bind(id).all();

  return ok(env, (results || []).map(u => maskContact(superAdmin, u, fu?.assigned_to)));
}

// ============================================================
// Update office (status + extend_days)
// ============================================================
async function updateOffice({ request, env, params, superAdmin }) {
  const id = toInt(params[0]);
  if (!id) return fail(env, 'id غلط', 400);
  if (!(await canSeeOffice(env, superAdmin, id))) return fail(env, 'المكتب مش موجود', 404);

  const b = await safeJson(request);
  if (!b) return fail(env, 'JSON غلط', 400);

  // نوع الحساب (مكتب / شركة): بيغيّر الكلمات والقوايم بس — مفيش بيانات بتتمسح
  if (b.org_type !== undefined) {
    if (!['firm', 'company'].includes(b.org_type)) return fail(env, 'نوع الحساب لازم يكون مكتب أو شركة', 400);
    const prev = await env.DB.prepare('SELECT org_type FROM office_settings WHERE office_id = ?').bind(id).first();
    await env.DB.prepare(
      `INSERT INTO office_settings (office_id, org_type) VALUES (?, ?) ON CONFLICT(office_id) DO UPDATE SET org_type = excluded.org_type`
    ).bind(id, b.org_type).run();
    clearAccessCache();
    await audit(env, {
      office_id: id, user_id: superAdmin.admin_id, action: 'org_type_change', entity: 'office', entity_id: id, request,
      metadata: { from: prev?.org_type || 'firm', to: b.org_type, by: superAdmin.admin_id },
    });
    if (!b.status && !b.extend_days) return ok(env, { updated: true, org_type: b.org_type });
  }

  // كل التغييرات بتعدّي على services/subscription-control.js (نفس منطق تاب «الاشتراكات»: سجل + إشعار للعميل)
  try {
    if (b.status === 'suspended') await suspendOffice(env, { officeId: id, reason: b.reason, by: superAdmin.admin_id });
    else if (b.status === 'active' || b.status === 'trial') await resumeOffice(env, { officeId: id, by: superAdmin.admin_id });

    if (b.extend_days) {
      const o = await env.DB.prepare(
        `SELECT o.status, s.plan, s.expires_at FROM offices o LEFT JOIN subscriptions s ON s.office_id = o.id WHERE o.id = ?`
      ).bind(id).first();
      if (o?.status === 'active' && !isLifetime(o.plan)) {
        // مشترك: المدة تتضاف على نهاية اشتراكه (أو من النهارده لو خلص)
        const base = Math.max(Date.now(), new Date(o.expires_at || 0).getTime() || 0);
        await setEndDate(env, { officeId: id, date: new Date(base + Number(b.extend_days) * 86400000).toISOString(), by: superAdmin.admin_id, reason: `مد ${b.extend_days} يوم` });
      } else {
        await extendTrial(env, { officeId: id, days: b.extend_days, by: superAdmin.admin_id });
      }
      await audit(env, {
        action: 'trial_extend', entity: 'office', entity_id: id, request, // من غير office_id: علشان ما يتحسبش «نشاط» للمكتب في المتابعة
        metadata: { days: b.extend_days, by: superAdmin.admin_id },
      });
    }
  } catch (err) {
    return fail(env, err.message, 400);
  }
  if (b.status) {
    await audit(env, {
      office_id: id, user_id: superAdmin.admin_id,
      action: 'status_change', entity: 'office',
      entity_id: id, metadata: { status: b.status }, request,
    });
  }

  return ok(env, { updated: true });
}

// ============================================================
// Delete office (كامل مع كل الجداول المرتبطة)
// ============================================================
async function deleteOffice({ env, params, superAdmin, request }) {
  const id = toInt(params[0]);
  if (!id) return fail(env, 'id غلط', 400);

  if (id === 1) return fail(env, 'مينفعش تحذف المكتب الأساسي', 403);

  const office = await env.DB.prepare(`SELECT id FROM offices WHERE id = ?`).bind(id).first();
  if (!office) return fail(env, 'المكتب مش موجود', 404);

  try {
    await env.DB.prepare(`DELETE FROM notifications WHERE office_id = ?`).bind(id).run();
    await env.DB.prepare(`DELETE FROM subscription_history WHERE office_id = ?`).bind(id).run();
    await env.DB.prepare(`DELETE FROM payment_requests WHERE office_id = ?`).bind(id).run();
    await env.DB.prepare(`DELETE FROM subscriptions WHERE office_id = ?`).bind(id).run();
    await env.DB.prepare(
      `DELETE FROM journal_lines WHERE entry_id IN (SELECT id FROM journal_entries WHERE office_id = ?)`
    ).bind(id).run();
    await env.DB.prepare(`DELETE FROM journal_entries WHERE office_id = ?`).bind(id).run();
    await env.DB.prepare(`DELETE FROM accounts WHERE office_id = ?`).bind(id).run();
    await env.DB.prepare(`DELETE FROM accounting_settings WHERE office_id = ?`).bind(id).run();
    await env.DB.prepare(
      `DELETE FROM invoice_lines WHERE invoice_id IN (SELECT id FROM invoices WHERE office_id = ?)`
    ).bind(id).run();
    await env.DB.prepare(`DELETE FROM invoices WHERE office_id = ?`).bind(id).run();
    await env.DB.prepare(`DELETE FROM task_expenses WHERE office_id = ?`).bind(id).run();
    await env.DB.prepare(`DELETE FROM expenses WHERE office_id = ?`).bind(id).run();
    await env.DB.prepare(
      `DELETE FROM session_expenses WHERE session_id IN (SELECT s.id FROM sessions s JOIN cases c ON c.id = s.case_id WHERE c.office_id = ?)`
    ).bind(id).run();
    await env.DB.prepare(`DELETE FROM payments WHERE office_id = ?`).bind(id).run();
    await env.DB.prepare(`DELETE FROM fees WHERE office_id = ?`).bind(id).run();
    await env.DB.prepare(`DELETE FROM documents WHERE office_id = ?`).bind(id).run();
    await env.DB.prepare(`DELETE FROM tasks WHERE office_id = ?`).bind(id).run();
    await env.DB.prepare(
      `DELETE FROM sessions WHERE case_id IN (SELECT id FROM cases WHERE office_id = ?)`
    ).bind(id).run();
    await env.DB.prepare(`DELETE FROM cases WHERE office_id = ?`).bind(id).run();
    await env.DB.prepare(`DELETE FROM clients WHERE office_id = ?`).bind(id).run();
    await env.DB.prepare(`DELETE FROM lawyers WHERE office_id = ?`).bind(id).run();
    await env.DB.prepare(`DELETE FROM outside_counsel WHERE office_id = ?`).bind(id).run();
    for (const tb of ['contract_events', 'contract_versions', 'contracts', 'legal_request_events', 'legal_request_files', 'legal_requests', 're_payments', 're_units', 're_projects']) {
      await env.DB.prepare(`DELETE FROM ${tb} WHERE office_id = ?`).bind(id).run().catch(() => {});
    }
    await env.DB.prepare(`DELETE FROM client_users WHERE office_id = ?`).bind(id).run();
    await env.DB.prepare(`DELETE FROM users WHERE office_id = ?`).bind(id).run();
    await env.DB.prepare(`DELETE FROM office_settings WHERE office_id = ?`).bind(id).run();
    await env.DB.prepare(`DELETE FROM offices WHERE id = ?`).bind(id).run();
  } catch (e) {
    console.error('deleteOffice DB error:', e.message);
    return fail(env, 'فشل الحذف: ' + e.message, 500);
  }

  await audit(env, {
    action: 'delete_office', entity: 'office', entity_id: id, request,
    metadata: { by: superAdmin.admin_id },
  });

  return ok(env, { deleted: true });
}

// ============================================================
// Change plan
// ============================================================
async function changePlan({ request, env, params, superAdmin }) {
  const id = toInt(params[0]);
  if (!id) return fail(env, 'id غلط', 400);
  if (!(await canSeeOffice(env, superAdmin, id))) return fail(env, 'المكتب مش موجود', 404);

  const b = await safeJson(request);
  if (!b || !b.plan) return fail(env, 'plan مطلوب', 400);

  const validPlans = ['free', 'starter', 'pro', 'plus', 'lifetime_basic', 'lifetime_pro'];
  if (!validPlans.includes(b.plan)) return fail(env, 'الباقة غلط', 400);

  if (b.plan === 'free') return fail(env, 'الباقة المجانية مش متاحة — استخدم «إيقاف» أو «مد التجربة»', 400);
  const sub = await getSubscription(env, id);
  // تفعيل حقيقي: المكتب يبقى نشط، التجربة تتشال، والمدة من النهارده أو من نهاية اشتراكه الحالي
  let res;
  try {
    res = await activatePlan(env, { officeId: id, plan: b.plan, days: b.days || 30, until: b.until || null, by: superAdmin.admin_id, reason: b.reason || 'تغيير من لوحة الإدارة' });
  } catch (err) { return fail(env, err.message, 400); }

  await audit(env, {
    office_id: id, action: 'plan_change', entity: 'subscription',
    entity_id: id, metadata: { from: sub?.plan || null, to: b.plan, by: superAdmin.admin_id, expires_at: res.expires_at }, request,
  });

  return ok(env, { plan: b.plan, status: 'active', expires_at: res.expires_at });
}

// ============================================================
// Reset user password
// ============================================================
async function resetUserPassword({ request, env, params, superAdmin }) {
  const id = toInt(params[0]);
  if (!id) return fail(env, 'id غلط', 400);
  const target = await env.DB.prepare(`SELECT id, office_id FROM users WHERE id = ?`).bind(id).first();
  // الموظف بيغيّر باسورد مستخدمين المكاتب اللي في نطاقه بس (المالك ومين عنده «يشوف كل العملاء»: الكل)
  if (!target || !(await canSeeOffice(env, superAdmin, target.office_id))) return fail(env, 'المستخدم مش موجود', 404);
  const b = await safeJson(request);
  if (!b || !isStr(b.new_password, 200) || b.new_password.length < 8) {
    return fail(env, 'كلمة السر لازم 8 حروف على الأقل', 400);
  }
  const { hash, salt } = await hashPassword(b.new_password);
  // بيفك القفل كمان لو الحساب اتقفل من كتر المحاولات الغلط
  await env.DB.prepare(`UPDATE users SET password_hash = ?, salt = ?, failed_logins = 0, locked_until = NULL WHERE id = ?`)
    .bind(hash, salt, id).run();
  await revokeTokensBefore(env, id); // أي جهاز داخل بكلمة السر القديمة بيخرج
  // استرجاع المدير اللي ضيّع موبايله وأكواد الاسترجاع: الدعم يوقف التحقق بخطوتين مع الباسورد الجديد (بعد التأكد من شخصيته)
  if (b.clear_2fa === true) {
    await env.DB.batch([
      env.DB.prepare('UPDATE users SET totp_secret = NULL, totp_enabled_at = NULL WHERE id = ?').bind(id),
      env.DB.prepare('DELETE FROM user_recovery_codes WHERE user_id = ?').bind(id),
    ]);
  }
  // أي طلب «نسيت كلمة السر» مفتوح للمستخدم ده يتقفل
  await env.DB.prepare(
    `UPDATE password_reset_requests SET status = 'done', handled_at = datetime('now') WHERE user_id = ? AND status = 'pending'`
  ).bind(id).run();
  await audit(env, {
    office_id: target.office_id, action: 'password_reset_by_super', entity: 'user', entity_id: id, request,
    metadata: { by: superAdmin?.admin_id, cleared_2fa: b.clear_2fa === true || undefined },
  });
  return ok(env, { updated: true });
}
// ============================================================
// 🛟 دعم العميل اللي اتلخبط: فك القفل / إيقاف التحقق بخطوتين / خروج من كل الأجهزة
// لازم سبب، وبيتسجل في سجل المكتب نفسه (صاحب المكتب بيشوفه «بواسطة دعم موكّل»)
// ============================================================
const SUPPORT_ACTIONS = {
  unlock: 'support_unlock',
  clear_2fa: 'support_clear_2fa',
  logout_all: 'support_logout_all',
};
async function supportAction({ request, env, params, superAdmin }) {
  const id = toInt(params[0]);
  const b = await safeJson(request);
  const action = SUPPORT_ACTIONS[b?.action];
  if (!id || !action) return fail(env, 'طلب غلط', 400);
  const reason = typeof b.reason === 'string' ? b.reason.trim().slice(0, 300) : '';
  if (reason.length < 5) return fail(env, 'اكتب السبب (وإزاي اتأكدت من شخصية العميل)', 400);
  const target = await env.DB.prepare('SELECT id, office_id FROM users WHERE id = ?').bind(id).first();
  if (!target || !(await canSeeOffice(env, superAdmin, target.office_id))) return fail(env, 'المستخدم مش موجود', 404);
  if (b.action === 'unlock') {
    await env.DB.prepare('UPDATE users SET failed_logins = 0, locked_until = NULL WHERE id = ?').bind(id).run();
  } else if (b.action === 'clear_2fa') {
    await env.DB.batch([
      env.DB.prepare('UPDATE users SET totp_secret = NULL, totp_enabled_at = NULL WHERE id = ?').bind(id),
      env.DB.prepare('DELETE FROM user_recovery_codes WHERE user_id = ?').bind(id),
    ]);
  } else {
    await revokeTokensBefore(env, id);
  }
  await audit(env, {
    office_id: target.office_id, action, entity: 'user', entity_id: id, request,
    metadata: { by: superAdmin?.admin_id, reason },
  });
  return ok(env, { done: true });
}

// ============================================================
// طلبات «نسيت كلمة السر»
// ============================================================
async function listPasswordRequests({ env }) {
  const { results } = await env.DB.prepare(
    `SELECT r.id, r.user_id, r.office_id, r.identifier, r.created_at,
            u.full_name, u.phone, u.email, u.role, o.name AS office_name, o.name_ar AS office_name_ar
     FROM password_reset_requests r
     LEFT JOIN users u ON u.id = r.user_id
     LEFT JOIN offices o ON o.id = r.office_id
     WHERE r.status = 'pending' ORDER BY r.id DESC LIMIT 50`
  ).all();
  return ok(env, results || []);
}

async function dismissPasswordRequest({ env, params, request, superAdmin }) {
  const id = toInt(params[0]);
  if (!id) return fail(env, 'id غلط', 400);
  await env.DB.prepare(
    `UPDATE password_reset_requests SET status = 'dismissed', handled_at = datetime('now') WHERE id = ? AND status = 'pending'`
  ).bind(id).run();
  await audit(env, { action: 'password_request_dismissed', entity: 'password_reset_request', entity_id: id, request, metadata: { by: superAdmin?.admin_id } });
  return ok(env, { dismissed: true });
}

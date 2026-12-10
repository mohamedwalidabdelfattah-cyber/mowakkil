// worker/routes/superadmin.js
// لوحة مسؤول المنصة

import { ok, fail } from '../lib/response.js';
import { hashPassword, verifyPassword } from '../lib/crypto.js';
import { signJWT } from '../lib/jwt.js';
import { checkRateLimit } from '../lib/rate-limit.js';
import { audit } from '../lib/audit.js';
import { isValidEmail, isStr, toInt, safeJson } from '../lib/validation.js';
import { getSubscription } from '../middleware/feature-gate.js';
import { activatePlan, extendTrial, setEndDate, suspendOffice, resumeOffice, isLifetime } from '../services/subscription-control.js';
import { providersHealth } from '../services/llm.js';
import { alertOwner, recentAlerts, channels, linkTelegram } from '../lib/monitor.js';
import { loadSuperAdmin, forgetSuperAdmin, officeScope, canSeeOffice, maskContact, SA_PERMISSIONS } from '../lib/sa-permissions.js';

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
];

export const protectedRoutes = [
  { method: 'GET',    path: '/api/superadmin/me',                                handler: me },
  { method: 'GET',    path: '/api/superadmin/stats',                             handler: getStats },
  { method: 'GET',    path: '/api/superadmin/offices',                           handler: listOffices },
  { method: 'GET',    path: /^\/api\/superadmin\/offices\/(\d+)$/,               handler: getOffice },
  { method: 'PATCH',  path: /^\/api\/superadmin\/offices\/(\d+)$/,               handler: updateOffice },
  { method: 'DELETE', path: /^\/api\/superadmin\/offices\/(\d+)$/,               handler: deleteOffice },
  { method: 'POST',   path: /^\/api\/superadmin\/offices\/(\d+)\/change-plan$/,  handler: changePlan },
  { method: 'GET',    path: /^\/api\/superadmin\/offices\/(\d+)\/users$/,        handler: getOfficeUsers },
  { method: 'PATCH',  path: /^\/api\/superadmin\/users\/(\d+)\/reset-password$/, handler: resetUserPassword },
  { method: 'GET',    path: '/api/superadmin/password-requests',                 handler: listPasswordRequests },
  { method: 'POST',   path: /^\/api\/superadmin\/password-requests\/(\d+)\/dismiss$/, handler: dismissPasswordRequest },
  // ✅ أدوات الذكاء الاصطناعي
  { method: 'GET',    path: '/api/superadmin/ai/health',                         handler: aiHealth },
  { method: 'GET',    path: '/api/superadmin/alerts',                            handler: listAlerts },
  { method: 'POST',   path: '/api/superadmin/alerts/test',                       handler: testAlert },
  { method: 'POST',   path: '/api/superadmin/ai/reindex-laws',                   handler: reindexLaws },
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

  const token = await signJWT({ super: true, admin_id: sa.id, name: sa.full_name }, env.JWT_SECRET);
  await env.DB.prepare(`UPDATE super_admins SET last_login_at = datetime('now') WHERE id = ?`)
    .bind(sa.id).run();
  forgetSuperAdmin(sa.id);
  const who = await loadSuperAdmin(env, { admin_id: sa.id });
  await audit(env, { action: 'sa_login', entity: 'super_admin', entity_id: sa.id, request });

  return ok(env, { token, name: sa.full_name, role: who?.role, permissions: who?.perms || [] });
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
      `SELECT plan, status, COUNT(*) as c FROM subscriptions GROUP BY plan, status`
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

  const planPrices = { free: 0, starter: 199, pro: 399, plus: 799 };
  let mrr = 0;
  (subs.results || []).forEach(s => {
    if (s.status === 'active') mrr += (planPrices[s.plan] || 0) * s.c;
  });

  return ok(env, {
    total_offices: offices?.c || 0,
    total_users: users?.c || 0,
    total_cases: cases?.c || 0,
    total_clients: clients?.c || 0,
    by_plan: byPlan,
    by_status: byStatus,
    mrr_egp: mrr,
    arr_egp: mrr * 12,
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
            (SELECT COALESCE(country, 'EG') FROM office_settings WHERE office_id = o.id) AS country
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
    `SELECT id, full_name, email, phone, role, active, created_at, last_login_at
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
  if (!target) return fail(env, 'المستخدم مش موجود', 404);
  const b = await safeJson(request);
  if (!b || !isStr(b.new_password, 200) || b.new_password.length < 8) {
    return fail(env, 'كلمة السر لازم 8 حروف على الأقل', 400);
  }
  const { hash, salt } = await hashPassword(b.new_password);
  // بيفك القفل كمان لو الحساب اتقفل من كتر المحاولات الغلط
  await env.DB.prepare(`UPDATE users SET password_hash = ?, salt = ?, failed_logins = 0, locked_until = NULL WHERE id = ?`)
    .bind(hash, salt, id).run();
  // أي طلب «نسيت كلمة السر» مفتوح للمستخدم ده يتقفل
  await env.DB.prepare(
    `UPDATE password_reset_requests SET status = 'done', handled_at = datetime('now') WHERE user_id = ? AND status = 'pending'`
  ).bind(id).run();
  await audit(env, {
    office_id: target.office_id, action: 'password_reset_by_super', entity: 'user', entity_id: id, request,
    metadata: { by: superAdmin?.admin_id },
  });
  return ok(env, { updated: true });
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

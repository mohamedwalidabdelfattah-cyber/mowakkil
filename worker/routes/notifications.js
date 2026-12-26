// worker/routes/notifications.js
// نظام الإشعارات
// - الإشعار بيتعمل مرة للمكتب (user_id = NULL) أو لمستخدم معيّن
// - القراءة والإخفاء لكل مستخدم لوحده (notification_reads) — قراية واحد مش بتقفل الإشعار عند الباقيين
// - كل مستخدم بيشوف بس الأنواع اللي من حقه (صلاحيات + "المكلّف بيها بس")
// - إعدادات المكتب (office_settings.notif_*) بتتحكم في الأنواع اللي بتتعمل أصلاً

import { ok, fail } from '../lib/response.js';
import { toInt } from '../lib/validation.js';
import { can } from '../lib/permissions.js';
import { pushConfigured, sendPush } from '../services/web-push.js';
import { notePushOffice } from '../lib/push-queue.js';

export const routes = [
  { method: 'GET',    path: '/api/notifications',                    handler: list },
  { method: 'GET',    path: '/api/notifications/count',              handler: count },
  { method: 'PATCH',  path: /^\/api\/notifications\/(\d+)\/read$/,   handler: markRead },
  { method: 'PATCH',  path: /^\/api\/notifications\/(\d+)\/unread$/, handler: markUnread },
  { method: 'POST',   path: '/api/notifications/mark-all-read',      handler: markAllRead },
  { method: 'DELETE', path: /^\/api\/notifications\/(\d+)$/,         handler: remove },
  { method: 'DELETE', path: '/api/notifications/clear-all',          handler: clearAll },
  { method: 'POST',   path: '/api/notifications/test',               handler: sendTest },
  // إعدادات المستخدم نفسه (كل محامي يتحكم في إشعاراته) + أجهزة Web Push
  { method: 'GET',    path: '/api/notifications/prefs',              handler: getMyPrefs },
  { method: 'PATCH',  path: '/api/notifications/prefs',              handler: putMyPrefs },
  { method: 'POST',   path: '/api/notifications/push/subscribe',     handler: pushSubscribe },
  { method: 'POST',   path: '/api/notifications/push/unsubscribe',   handler: pushUnsubscribe },
];

// ============================================================
// الأنواع: الفئة (إعداد المكتب) + الصلاحية المطلوبة للعرض
// ============================================================
export const NOTIF_TYPES = {
  session_reminder: { pref: 'notif_sessions', perm: 'agenda.view',   cat: 'session' },
  session_created:  { pref: 'notif_sessions', perm: 'agenda.view',   cat: 'session' },
  event_reminder:   { pref: 'notif_events',   perm: 'agenda.view',   cat: 'event' },
  task_due:         { pref: 'notif_tasks',    perm: 'tasks.view',    cat: 'task' },
  task_assigned:    { pref: 'notif_tasks',    perm: 'tasks.view',    cat: 'task' },
  fee_overdue:      { pref: 'notif_fees',     perm: 'fees.view',     cat: 'fee' },
  payment_received: { pref: 'notif_payments', perm: 'fees.view',     cat: 'payment' },
  invoice_created:  { pref: 'notif_payments', perm: 'invoices.view', cat: 'payment' },
  case_created:     { pref: 'notif_cases',    perm: 'cases.view',    cat: 'case' },
  appeal_deadline:  { pref: 'notif_cases',    perm: 'cases.view',    cat: 'case' }, // مواعيد الطعن (قبلها بـ 7 و3 ويوم ويومها)
  limitation_deadline: { pref: 'notif_cases', perm: 'cases.view',    cat: 'case' }, // التقادم (قبله بـ 30 و7 ويوم ويومه)
  poa_expiry:       { pref: 'notif_clients',  perm: 'clients.view',  cat: 'client' }, // التوكيل بيخلص (قبله بـ 30 و7 ويوم ويومه)
  client_created:   { pref: 'notif_clients',  perm: 'clients.view',  cat: 'client' },
  // سجل العقود (حسابات الشركات بس)
  contract_expiry:  { pref: 'notif_cases',    perm: 'cases.view',    cat: 'case' }, // العقد بيخلص (قبله بـ 90/60/30/7 ويومه)
  contract_notice:  { pref: 'notif_cases',    perm: 'cases.view',    cat: 'case' }, // آخر ميعاد للإخطار بعدم التجديد
  contract_renewed: { pref: 'notif_cases',    perm: 'cases.view',    cat: 'case' }, // اتجدد تلقائي
  contract_approval:{ pref: 'notif_cases',    perm: 'cases.view',    cat: 'case' }, // دورك تعتمد العقد (مستويات الاعتماد)
  // طلبات الإدارات (حسابات الشركات بس)
  legal_request_new:      { pref: 'notif_cases', perm: 'cases.view', cat: 'case' }, // طلب جديد من إدارة
  legal_request_assigned: { pref: 'notif_cases', perm: 'cases.view', cat: 'case' }, // اتكلّفت بطلب
  legal_request_overdue:  { pref: 'notif_cases', perm: 'cases.view', cat: 'case' }, // الطلب عدّى ميعاد الرد
  re_payments_due:        { pref: 'notif_cases', perm: 'cases.view', cat: 'case' }, // حزمة العقارات: ملخص شيكات/أقساط النهارده والمتأخرة
  legal_request_update:   { pref: null,          perm: null,         cat: 'case' }, // رد أو تغيير حالة (للطالب أو المسؤول — بالاسم)
  limit_reached:    { pref: null, perm: 'subscription.manage', cat: 'system' },
  limit_warning:    { pref: null, perm: 'subscription.manage', cat: 'system' },
  test:             { pref: null, perm: null, cat: 'system' },
  expense_approval: { pref: null, perm: 'settings.manage', cat: 'fee' },
  expense_decision: { pref: null, perm: null, cat: 'fee' },
  // الاشتراك: تفعيل / رفض طلب دفع / مد التجربة / تذكير قبل النهاية — لصاحب صلاحية الاشتراك (مالك المكتب)
  subscription_update:   { pref: null, perm: 'subscription.manage', cat: 'system' },
  subscription_reminder: { pref: null, perm: 'subscription.manage', cat: 'system' },
};

// إعدادات المكتب (كاش قصير عشان الـ cron بيعمل إشعارات كتير ورا بعض)
const prefsCache = new Map();
async function officePrefs(env, officeId) {
  const hit = prefsCache.get(officeId);
  if (hit && Date.now() - hit.t < 60000) return hit.v;
  let v = {};
  try {
    v = (await env.DB.prepare('SELECT * FROM office_settings WHERE office_id = ?').bind(officeId).first()) || {};
  } catch { v = {}; }
  prefsCache.set(officeId, { v, t: Date.now() });
  return v;
}
export async function notifEnabled(env, officeId, type) {
  const pref = NOTIF_TYPES[type]?.pref;
  if (!pref) return true;
  const s = await officePrefs(env, officeId);
  return s[pref] === undefined || s[pref] === null ? true : Number(s[pref]) === 1;
}
export function clearPrefsCache(officeId) { prefsCache.delete(officeId); }

// الفئات اللي المستخدم يقدر يقفلها لنفسه (نفس مفاتيح إعدادات المكتب)
export const USER_PREF_KEYS = [...new Set(Object.values(NOTIF_TYPES).map(t => t.pref).filter(Boolean))];

// التذكيرات اليومية (بتتعمل من الـ cron الصبح بدري) — بتوصل الجهاز في الساعة اللي المستخدم اختارها
export const REMIND_TYPES = ['session_reminder', 'task_due', 'event_reminder', 'fee_overdue', 'appeal_deadline', 'limitation_deadline', 'poa_expiry', 'contract_expiry', 'contract_notice'];
const hour = (v, d) => { const n = Number(v); return Number.isInteger(n) && n >= 0 && n <= 23 ? n : d; };

// إعدادات المستخدم (سطر واحد بالـ PRIMARY KEY). لو الجدول لسه مش موجود → الافتراضي
export async function userPrefs(env, userId) {
  const def = { exists: false, muted: [], quiet_hours: true, last_push_id: 0, quiet_from: 22, quiet_to: 7, remind_hour: 7 };
  let r = null;
  try {
    r = await env.DB.prepare('SELECT * FROM user_notif_prefs WHERE user_id = ?').bind(userId).first();
  } catch { return def; }
  if (!r) return def;
  return {
    exists: true,
    muted: String(r.muted || '').split(',').map(x => x.trim()).filter(k => USER_PREF_KEYS.includes(k)),
    quiet_hours: Number(r.quiet_hours) === 1,
    last_push_id: Number(r.last_push_id || 0),
    // الأعمدة دي من 058 — قبلها الافتراضي
    quiet_from: hour(r.quiet_from, 22),
    quiet_to: hour(r.quiet_to, 7),
    remind_hour: hour(r.remind_hour, 7),
  };
}
// الأنواع اللي المستخدم قافلها لنفسه
export function mutedTypes(muted) {
  if (!muted?.length) return [];
  return Object.entries(NOTIF_TYPES).filter(([, t]) => t.pref && muted.includes(t.pref)).map(([k]) => k);
}
export async function getOfficePrefs(env, officeId) {
  return officePrefs(env, officeId);
}

// ============================================================
// Helper: إنشاء إشعار (بيحترم إعدادات المكتب)
// ============================================================
export async function createNotification(env, {
  officeId, userId = null, type, title, body = null, link = null,
  icon = '🔔', priority = 'normal', referenceType = null, referenceId = null, dueAt = null,
}) {
  try {
    if (!(await notifEnabled(env, officeId, type))) return false;
    await env.DB.prepare(
      `INSERT INTO notifications
        (office_id, user_id, type, title, body, link, icon, priority,
         reference_type, reference_id, due_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?)`
    ).bind(
      officeId, userId, type, title, body, link, icon, priority,
      referenceType, referenceId, dueAt
    ).run();
    // يوصل على أجهزة المكتب على طول (بعد ما الرد يرجع) — مش يستنى الفحص الدوري
    notePushOffice(officeId);
    return true;
  } catch (e) {
    console.error('createNotification failed:', e.message);
    return false;
  }
}

// ============================================================
// شروط العرض للمستخدم ده
// ============================================================
export function visibility(access, authUser, muted = []) {
  const uid = authUser.user_id;
  let sql = ` AND n.office_id = ? AND (n.user_id IS NULL OR n.user_id = ?)
              AND COALESCE(r.hidden, 0) = 0`;
  const binds = [authUser.office_id, uid];

  // الأنواع اللي مش من حقه
  // + الأنواع اللي هو قافلها لنفسه من الإعدادات
  // «موظف من الإدارات»: إشعارات طلباته هو بس (بالاسم)
  if (access?.role === 'requester') {
    sql += ` AND n.user_id = ? AND n.type = 'legal_request_update'`;
    binds.push(uid);
    return { sql, binds };
  }
  const blocked = [...new Set([...Object.entries(NOTIF_TYPES)
    .filter(([, t]) => t.perm && !(access?.role === 'admin' || can(access, t.perm)))
    .map(([k]) => k), ...mutedTypes(muted)])];
  if (blocked.length) {
    sql += ` AND n.type NOT IN (${blocked.map(() => '?').join(',')})`;
    binds.push(...blocked);
  }

  // "المكلّف بيها بس": الجلسات والقضايا والمواعيد بتاعة قضاياه بس
  if (access?.scope === 'assigned') {
    sql += `
      AND (n.reference_type IS NOT 'session' OR n.reference_id IN (
            SELECT s.id FROM sessions s JOIN case_members cm ON cm.case_id = s.case_id WHERE cm.user_id = ?))
      AND (n.reference_type IS NOT 'case' OR n.reference_id IN (SELECT case_id FROM case_members WHERE user_id = ?))
      AND (n.reference_type IS NOT 'judgment' OR n.reference_id IN (
            SELECT j.id FROM judgments j JOIN case_members cm ON cm.case_id = j.case_id WHERE cm.user_id = ?))
      AND (n.reference_type IS NOT 'limitation' OR n.reference_id IN (
            SELECT l.id FROM limitations l WHERE (l.case_id IS NULL AND l.created_by = ?)
              OR l.case_id IN (SELECT case_id FROM case_members WHERE user_id = ?)))
      AND (n.reference_type IS NOT 'event' OR n.reference_id IN (
            SELECT e.id FROM agenda_events e WHERE e.user_id = ?
              OR e.case_id IN (SELECT case_id FROM case_members WHERE user_id = ?)))`;
    binds.push(uid, uid, uid, uid, uid, uid, uid);
    if (access.orgType === 'company') {
      sql += `
      AND (n.reference_type IS NOT 'contract' OR n.reference_id IN (
            SELECT k.id FROM contracts k WHERE k.owner_user_id = ? OR k.created_by = ?
              OR k.case_id IN (SELECT case_id FROM case_members WHERE user_id = ?)))
      AND (n.reference_type IS NOT 'legal_request' OR n.user_id = ?)`;
      binds.push(uid, uid, uid, uid);
    }
  } else if (access?.orgType === 'company' && access.role !== 'admin') {
    // وضع الشركة: إشعارات القضايا السرية (والجلسات والأحكام بتاعتها) لفريقها بس
    const hidden = `SELECT id FROM cases WHERE office_id = ? AND confidential = 1 AND id NOT IN (SELECT case_id FROM case_members WHERE user_id = ?)`;
    sql += `
      AND (n.reference_type IS NOT 'case' OR n.reference_id NOT IN (${hidden}))
      AND (n.reference_type IS NOT 'session' OR n.reference_id NOT IN (SELECT s.id FROM sessions s WHERE s.case_id IN (${hidden})))
      AND (n.reference_type IS NOT 'judgment' OR n.reference_id NOT IN (SELECT j.id FROM judgments j WHERE j.case_id IN (${hidden})))`;
    // العقود السرية (إلا لو هو المسؤول أو اللي ضافها) وعقود القضايا السرية اللي مش في فريقها
    sql += `
      AND (n.reference_type IS NOT 'contract' OR n.reference_id NOT IN (
            SELECT k.id FROM contracts k WHERE k.office_id = ? AND (
              (k.confidential = 1 AND COALESCE(k.owner_user_id, 0) != ? AND COALESCE(k.created_by, 0) != ?)
              OR k.case_id IN (${hidden}))))`;
    const o = authUser.office_id;
    binds.push(o, uid, o, uid, o, uid, o, uid, uid, o, uid);
  }
  return { sql, binds };
}

const JOIN_READS = `LEFT JOIN notification_reads r ON r.notification_id = n.id AND r.user_id = ?`;
const IS_READ = `(CASE WHEN r.read_at IS NOT NULL OR n.is_read = 1 THEN 1 ELSE 0 END)`;

// ============================================================
// 1) قائمة الإشعارات
// ============================================================
async function list({ env, authUser, access, url }) {
  const limit = Math.min(Math.max(parseInt(url.searchParams.get('limit') || '30', 10) || 30, 1), 100);
  const filter = url.searchParams.get('filter') || 'all'; // all | unread
  const before = toInt(url.searchParams.get('before')); // للصفحات: أقدم من id معيّن
  const v = visibility(access, authUser, (await userPrefs(env, authUser.user_id)).muted);

  let q = `SELECT n.id, n.type, n.title, n.body, n.link, n.icon, n.priority, n.reference_type, n.reference_id,
                  n.due_at, n.created_at, ${IS_READ} AS is_read
           FROM notifications n ${JOIN_READS}
           WHERE 1 = 1 ${v.sql}`;
  const binds = [authUser.user_id, ...v.binds];
  if (filter === 'unread') q += ` AND ${IS_READ} = 0`;
  if (before) { q += ' AND n.id < ?'; binds.push(before); }
  q += ' ORDER BY n.created_at DESC, n.id DESC LIMIT ?';
  binds.push(limit + 1);

  const { results } = await env.DB.prepare(q).bind(...binds).all();
  const rows = results || [];
  const more = rows.length > limit;
  const items = rows.slice(0, limit).map(n => ({ ...n, category: NOTIF_TYPES[n.type]?.cat || 'system' }));
  return ok(env, { items, more });
}

// ============================================================
// 2) عدد غير المقروء
// ============================================================
async function count({ env, authUser, access }) {
  const v = visibility(access, authUser, (await userPrefs(env, authUser.user_id)).muted);
  const r = await env.DB.prepare(
    `SELECT COUNT(*) AS c FROM notifications n ${JOIN_READS}
     WHERE ${IS_READ} = 0 ${v.sql}`
  ).bind(authUser.user_id, ...v.binds).first();
  return ok(env, { unread: r?.c || 0 });
}

// بيتأكد إن الإشعار من حق المستخدم ده
async function ownNotification(env, authUser, access, id) {
  const v = visibility(access, authUser);
  return env.DB.prepare(
    `SELECT n.id FROM notifications n ${JOIN_READS} WHERE n.id = ? ${v.sql}`
  ).bind(authUser.user_id, id, ...v.binds).first();
}

const UPSERT = {
  read: `INSERT INTO notification_reads (notification_id, user_id, read_at, hidden) VALUES (?, ?, datetime('now'), 0)
         ON CONFLICT(notification_id, user_id) DO UPDATE SET read_at = COALESCE(read_at, datetime('now'))`,
  unread: `INSERT INTO notification_reads (notification_id, user_id, read_at, hidden) VALUES (?, ?, NULL, 0)
           ON CONFLICT(notification_id, user_id) DO UPDATE SET read_at = NULL`,
  hide: `INSERT INTO notification_reads (notification_id, user_id, read_at, hidden) VALUES (?, ?, datetime('now'), 1)
         ON CONFLICT(notification_id, user_id) DO UPDATE SET hidden = 1, read_at = COALESCE(read_at, datetime('now'))`,
};
async function upsertRead(env, id, uid, { read, hidden }) {
  const sql = hidden ? UPSERT.hide : read ? UPSERT.read : UPSERT.unread;
  await env.DB.prepare(sql).bind(id, uid).run();
}

// ============================================================
// 3) مقروء / مش مقروء
// ============================================================
async function markRead({ env, authUser, access, params }) {
  const id = toInt(params[0]);
  if (!id || !(await ownNotification(env, authUser, access, id))) return fail(env, 'الإشعار مش موجود', 404);
  await upsertRead(env, id, authUser.user_id, { read: true });
  return ok(env, { updated: true });
}

async function markUnread({ env, authUser, access, params }) {
  const id = toInt(params[0]);
  if (!id || !(await ownNotification(env, authUser, access, id))) return fail(env, 'الإشعار مش موجود', 404);
  // الإشعارات القديمة (قبل القراءة لكل مستخدم) كان is_read عليها للمكتب كله — منقدرش نرجّعها إلا للكل
  await upsertRead(env, id, authUser.user_id, { read: false });
  await env.DB.prepare('UPDATE notifications SET is_read = 0 WHERE id = ? AND is_read = 1').bind(id).run();
  return ok(env, { updated: true });
}

// ============================================================
// 4) تعليم الكل كمقروء
// ============================================================
async function markAllRead({ env, authUser, access }) {
  const v = visibility(access, authUser, (await userPrefs(env, authUser.user_id)).muted);
  await env.DB.prepare(
    `INSERT INTO notification_reads (notification_id, user_id, read_at, hidden)
     SELECT n.id, ?, datetime('now'), 0 FROM notifications n ${JOIN_READS}
     WHERE ${IS_READ} = 0 ${v.sql}
     ON CONFLICT(notification_id, user_id) DO UPDATE SET read_at = COALESCE(read_at, datetime('now'))`
  ).bind(authUser.user_id, authUser.user_id, ...v.binds).run();
  return ok(env, { updated: true });
}

// ============================================================
// 5) إخفاء إشعار (عند المستخدم ده بس)
// ============================================================
async function remove({ env, authUser, access, params }) {
  const id = toInt(params[0]);
  if (!id || !(await ownNotification(env, authUser, access, id))) return fail(env, 'الإشعار مش موجود', 404);
  await upsertRead(env, id, authUser.user_id, { read: true, hidden: true });
  return ok(env, { deleted: true });
}

// ============================================================
// 6) مسح الكل (عند المستخدم ده بس)
// ============================================================
async function clearAll({ env, authUser, access }) {
  const v = visibility(access, authUser, (await userPrefs(env, authUser.user_id)).muted);
  await env.DB.prepare(
    `INSERT INTO notification_reads (notification_id, user_id, read_at, hidden)
     SELECT n.id, ?, datetime('now'), 1 FROM notifications n ${JOIN_READS}
     WHERE 1 = 1 ${v.sql}
     ON CONFLICT(notification_id, user_id) DO UPDATE SET hidden = 1, read_at = COALESCE(read_at, datetime('now'))`
  ).bind(authUser.user_id, authUser.user_id, ...v.binds).run();
  return ok(env, { cleared: true });
}

// ============================================================
// 7) إشعار تجريبي (من الإعدادات)
// ============================================================
async function sendTest({ env, authUser }) {
  await createNotification(env, {
    officeId: authUser.office_id,
    userId: authUser.user_id,
    type: 'test',
    title: 'إشعار تجريبي',
    body: 'الإشعارات شغالة تمام ✓ — هتوصلك هنا وعلى أجهزتك اللي فعّلت عليها الإشعارات.',
    icon: '🔔',
    priority: 'normal',
  });
  // وعلى أجهزته على طول (حتى لو التطبيق مقفول) — من غير ساعات الهدوء، هو اللي طالبه دلوقتي
  let devices = 0, delivered = 0;
  if (pushConfigured(env)) {
    try {
      const { results } = await env.DB.prepare(
        'SELECT id, endpoint, p256dh, auth FROM push_subscriptions WHERE user_id = ? LIMIT 10'
      ).bind(authUser.user_id).all();
      devices = (results || []).length;
      for (const sub of results || []) {
        const r = await sendPush(env, sub, { title: 'إشعار تجريبي', body: 'الإشعارات شغالة على الجهاز ده ✓', link: '', tag: 'mowakkil-test' }, { ttl: 600, urgency: 'high' });
        if (r.ok) delivered++;
        if (r.gone) await env.DB.prepare('DELETE FROM push_subscriptions WHERE id = ?').bind(sub.id).run();
      }
    } catch (e) { console.warn('test push failed:', e.message); }
  }
  return ok(env, { sent: true, devices, delivered });
}

// ============================================================
// 8) إعداداتي أنا (كل مستخدم) + أجهزة Web Push
// ============================================================
async function getMyPrefs({ env, authUser }) {
  const p = await userPrefs(env, authUser.user_id);
  let devices = 0;
  try {
    const r = await env.DB.prepare('SELECT COUNT(*) AS c FROM push_subscriptions WHERE user_id = ?').bind(authUser.user_id).first();
    devices = r?.c || 0;
  } catch {}
  return ok(env, {
    muted: p.muted,
    quiet_hours: p.quiet_hours,
    quiet_from: p.quiet_from,
    quiet_to: p.quiet_to,
    remind_hour: p.remind_hour,
    push: { configured: pushConfigured(env), public_key: env.VAPID_PUBLIC_KEY || null, devices },
  });
}

async function ensurePrefsRow(env, authUser) {
  // أول مرة: آخر إشعار موجود دلوقتي يعتبر "اتبعت" — عشان أول push ميجيبش إشعارات قديمة
  await env.DB.prepare(
    `INSERT INTO user_notif_prefs (user_id, office_id, last_push_id, last_remind_id)
     VALUES (?1, ?2, COALESCE((SELECT MAX(id) FROM notifications), 0), COALESCE((SELECT MAX(id) FROM notifications), 0))
     ON CONFLICT(user_id) DO NOTHING`
  ).bind(authUser.user_id, authUser.office_id).run();
}

async function putMyPrefs({ env, authUser, request }) {
  let body = {};
  try { body = await request.json(); } catch {}
  const muted = Array.isArray(body.muted) ? body.muted.filter(k => USER_PREF_KEYS.includes(k)) : null;
  const quiet = body.quiet_hours === undefined ? null : (body.quiet_hours ? 1 : 0);
  // المواعيد: ساعة من 0 لـ 23 بتوقيت القاهرة
  const times = {};
  for (const k of ['quiet_from', 'quiet_to', 'remind_hour']) {
    if (body[k] === undefined) continue;
    const h = hour(body[k], null);
    if (h === null) return fail(env, 'الساعة لازم تكون من 0 لـ 23', 400);
    times[k] = h;
  }
  try {
    await ensurePrefsRow(env, authUser);
    if (muted) await env.DB.prepare(`UPDATE user_notif_prefs SET muted = ?, updated_at = datetime('now') WHERE user_id = ?`).bind(muted.join(','), authUser.user_id).run();
    if (quiet !== null) await env.DB.prepare(`UPDATE user_notif_prefs SET quiet_hours = ?, updated_at = datetime('now') WHERE user_id = ?`).bind(quiet, authUser.user_id).run();
    const keys = Object.keys(times);
    if (keys.length) {
      await env.DB.prepare(`UPDATE user_notif_prefs SET ${keys.map(k => k + ' = ?').join(', ')}, updated_at = datetime('now') WHERE user_id = ?`)
        .bind(...keys.map(k => times[k]), authUser.user_id).run();
    }
  } catch (e) {
    console.error('putMyPrefs failed:', e.message);
    return fail(env, 'مقدرناش نحفظ الإعداد دلوقتي — جرّب تاني', 500);
  }
  return ok(env, { saved: true });
}

const isPushEndpoint = (u) => {
  try { const x = new URL(u); return x.protocol === 'https:' && x.hostname.length > 3; } catch { return false; }
};

async function pushSubscribe({ env, authUser, request }) {
  if (!pushConfigured(env)) return fail(env, 'إشعارات الجهاز مش متاحة دلوقتي', 503);
  let b = {};
  try { b = await request.json(); } catch {}
  const endpoint = String(b.endpoint || '');
  const p256dh = String(b.keys?.p256dh || '');
  const auth = String(b.keys?.auth || '');
  if (!isPushEndpoint(endpoint) || endpoint.length > 1000 || !/^[\w-]{80,100}$/.test(p256dh) || !/^[\w-]{16,32}$/.test(auth)) {
    return fail(env, 'بيانات الجهاز مش صحيحة', 400);
  }
  const ua = String(request.headers.get('user-agent') || '').slice(0, 200);
  try {
    await ensurePrefsRow(env, authUser);
    // نفس الجهاز ممكن يكون كان مسجّل لمستخدم تاني (خرج ودخل بحساب تاني) → يبقى للي داخل دلوقتي
    await env.DB.prepare(
      `INSERT INTO push_subscriptions (user_id, office_id, endpoint, p256dh, auth, user_agent)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(endpoint) DO UPDATE SET user_id = excluded.user_id, office_id = excluded.office_id,
         p256dh = excluded.p256dh, auth = excluded.auth, user_agent = excluded.user_agent`
    ).bind(authUser.user_id, authUser.office_id, endpoint, p256dh, auth, ua).run();
    // حد أقصى 10 أجهزة للمستخدم (الأقدم يتشال)
    await env.DB.prepare(
      `DELETE FROM push_subscriptions WHERE user_id = ? AND id NOT IN (
         SELECT id FROM push_subscriptions WHERE user_id = ? ORDER BY id DESC LIMIT 10)`
    ).bind(authUser.user_id, authUser.user_id).run();
  } catch (e) {
    console.error('pushSubscribe failed:', e.message);
    return fail(env, 'مقدرناش نفعّل الإشعارات على الجهاز ده — جرّب تاني', 500);
  }
  return ok(env, { subscribed: true });
}

async function pushUnsubscribe({ env, authUser, request }) {
  let b = {};
  try { b = await request.json(); } catch {}
  const endpoint = String(b.endpoint || '');
  try {
    if (endpoint) await env.DB.prepare('DELETE FROM push_subscriptions WHERE endpoint = ? AND user_id = ?').bind(endpoint, authUser.user_id).run();
  } catch {}
  return ok(env, { unsubscribed: true });
}

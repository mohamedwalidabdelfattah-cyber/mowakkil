// worker/routes/sa-team.js
// فريق المبيعات/التليسيلز في لوحة الإدارة:
//  - حسابات الفريق وصلاحياتهم (المالك بس)
//  - فلترة العملاء للمكالمات والمتابعة (crm)
//  - توزيع الشغل (مهام مكالمة/واتساب/متابعة) ومتابعته
//  - تسجيل نتيجة كل تواصل + ميعاد المتابعة الجاية
//  - أداء كل موظف
// الصلاحية العامة لكل مسار في lib/sa-permissions.js (بتتطبق في index.js)، والنطاق (عملاء مين) هنا.
// كل الاستعلامات على قد عدد المكاتب (~150) أو بفهارس — مفيش مسح جداول كبيرة ومفيش كتابة مع كل عرض.

import { ok, fail } from '../lib/response.js';
import { hashPassword } from '../lib/crypto.js';
import { audit } from '../lib/audit.js';
import { isValidEmail, isStr, toInt, safeJson } from '../lib/validation.js';
import { classify, SEGMENTS } from './followup.js';
import { stateFields } from '../services/subscription-control.js';
import {
  SA_PERMISSIONS, SA_PRESETS, cleanPermissions, forgetSuperAdmin,
  saCan, officeScope, canSeeOffice, maskContact,
} from '../lib/sa-permissions.js';

export const OUTCOMES = {
  answered: 'رد واتكلمنا',
  no_answer: 'ما ردّش',
  busy: 'مشغول',
  callback: 'يكلّمني تاني',
  interested: 'مهتم',
  not_interested: 'مش مهتم',
  subscribed: 'اشترك',
  wrong_number: 'رقم غلط',
  sent: 'اتبعتله رسالة',
};
export const CHANNELS = { call: 'مكالمة', whatsapp: 'واتساب', meeting: 'مقابلة' };
export const KINDS = { call: 'مكالمة', whatsapp: 'رسالة واتساب', followup: 'متابعة' };
export const CRM_STATUS = {
  ...SEGMENTS,             // not_started / stalled / active / ending / expired (للتجربة)
  subscribed: 'مشترك',
  renew_soon: 'اشتراكه بيخلص (تجديد)',
  lapsed: 'اشتراكه خلص ومجدّدش',
  cancelled: 'موقوف/ملغي',
};

const P = '/api/superadmin';
export const routes = [
  { method: 'GET',   path: `${P}/team`,                               handler: listTeam },
  { method: 'POST',  path: `${P}/team`,                               handler: createMember },
  { method: 'PATCH', path: /^\/api\/superadmin\/team\/(\d+)$/,        handler: updateMember },
  { method: 'POST',  path: /^\/api\/superadmin\/team\/(\d+)\/reassign$/, handler: reassignAll },
  { method: 'GET',   path: `${P}/team/agents`,                        handler: listAgents },
  { method: 'GET',   path: `${P}/team/performance`,                   handler: performance },
  { method: 'GET',   path: `${P}/crm`,                                handler: crmList },
  { method: 'GET',   path: /^\/api\/superadmin\/offices\/(\d+)\/history$/, handler: officeHistory },
  { method: 'POST',  path: `${P}/work/assign`,                        handler: assignWork },
  { method: 'GET',   path: `${P}/work/tasks`,                         handler: listTasks },
  { method: 'GET',   path: `${P}/work/today`,                         handler: myToday },
  { method: 'PATCH', path: /^\/api\/superadmin\/work\/tasks\/(\d+)$/, handler: updateTask },
  { method: 'POST',  path: `${P}/work/contacts`,                      handler: logContact },
];

// تاريخ النهارده بتوقيت مصر (YYYY-MM-DD)
export function cairoToday(d = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}
// بداية النهارده بتوقيت مصر، بصيغة D1 (UTC 'YYYY-MM-DD HH:MM:SS') — للمقارنة مع created_at
export function cairoDayStartUtc(now = new Date()) {
  const h = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Cairo', hour: '2-digit', hourCycle: 'h23' }).format(now));
  const offset = (h - now.getUTCHours() + 24) % 24; // +2 شتاء / +3 صيف
  const start = new Date(Date.parse(cairoToday(now) + 'T00:00:00Z') - offset * 3600e3);
  return start.toISOString().slice(0, 19).replace('T', ' ');
}
const isDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
const clip = (s, n) => (s == null ? null : String(s).trim().slice(0, n) || null);

// ============================================================
// الفريق (المالك بس)
// ============================================================
async function listTeam({ env }) {
  const [{ results: members }, { results: assigned }, { results: open }] = await Promise.all([
    env.DB.prepare(
      `SELECT id, full_name, email, phone, job_title, role, permissions, active, last_login_at, created_at
       FROM super_admins ORDER BY (role = 'owner') DESC, active DESC, id`
    ).all(),
    env.DB.prepare('SELECT assigned_to, COUNT(*) AS n FROM office_followup WHERE assigned_to IS NOT NULL GROUP BY assigned_to').all(),
    env.DB.prepare(
      `SELECT assigned_to, COUNT(*) AS n, SUM(CASE WHEN due_at < ? THEN 1 ELSE 0 END) AS overdue
       FROM sa_tasks WHERE status = 'open' GROUP BY assigned_to`
    ).bind(cairoToday()).all(),
  ]);
  const a = new Map((assigned || []).map(r => [r.assigned_to, r.n]));
  const o = new Map((open || []).map(r => [r.assigned_to, r]));
  const rows = (members || []).map(m => {
    let perms = [];
    try { perms = cleanPermissions(JSON.parse(m.permissions || '[]')); } catch {}
    const isOwner = (m.role || 'owner') === 'owner';
    return {
      id: m.id, full_name: m.full_name, email: m.email, phone: m.phone, job_title: m.job_title,
      role: isOwner ? 'owner' : 'staff', permissions: isOwner ? Object.keys(SA_PERMISSIONS) : perms,
      active: m.active !== 0, last_login_at: m.last_login_at, created_at: m.created_at,
      assigned_offices: a.get(m.id) || 0, open_tasks: o.get(m.id)?.n || 0, overdue_tasks: o.get(m.id)?.overdue || 0,
    };
  });
  return ok(env, { members: rows, catalog: SA_PERMISSIONS, presets: SA_PRESETS });
}

async function createMember({ request, env, superAdmin }) {
  const b = await safeJson(request);
  if (!b) return fail(env, 'JSON غلط', 400);
  const email = String(b.email || '').trim().toLowerCase();
  if (!isStr(b.full_name, 120) || !b.full_name.trim()) return fail(env, 'اكتب اسم الموظف', 400);
  if (!isValidEmail(email)) return fail(env, 'صيغة الإيميل غلط', 400);
  if (!isStr(b.password, 200) || b.password.length < 8) return fail(env, 'كلمة السر لازم 8 حروف على الأقل', 400);
  const dup = await env.DB.prepare('SELECT id FROM super_admins WHERE email = ?').bind(email).first();
  if (dup) return fail(env, 'الإيميل ده مستخدم لحساب تاني في الفريق', 409);
  const perms = cleanPermissions(b.permissions);
  const { hash, salt } = await hashPassword(b.password);
  const r = await env.DB.prepare(
    `INSERT INTO super_admins (email, password_hash, salt, full_name, phone, job_title, role, permissions, active, created_by)
     VALUES (?,?,?,?,?,?, 'staff', ?, 1, ?)`
  ).bind(email, hash, salt, b.full_name.trim(), clip(b.phone, 30), clip(b.job_title, 60), JSON.stringify(perms), superAdmin.admin_id).run();
  await audit(env, {
    action: 'sa_staff_create', entity: 'super_admin', entity_id: r.meta.last_row_id, request,
    metadata: { by: superAdmin.admin_id, permissions: perms },
  });
  return ok(env, { id: r.meta.last_row_id }, 201);
}

async function updateMember({ request, env, params, superAdmin }) {
  const id = toInt(params[0]);
  const b = await safeJson(request);
  if (!id || !b) return fail(env, 'بيانات ناقصة', 400);
  const m = await env.DB.prepare('SELECT id, role FROM super_admins WHERE id = ?').bind(id).first();
  if (!m) return fail(env, 'الحساب مش موجود', 404);
  const isOwner = (m.role || 'owner') === 'owner';
  const sets = [], binds = [], changed = {};
  if (b.full_name !== undefined) {
    if (!isStr(b.full_name, 120) || !b.full_name.trim()) return fail(env, 'الاسم مطلوب', 400);
    sets.push('full_name = ?'); binds.push(b.full_name.trim()); changed.full_name = true;
  }
  if (b.phone !== undefined) { sets.push('phone = ?'); binds.push(clip(b.phone, 30)); changed.phone = true; }
  if (b.job_title !== undefined) { sets.push('job_title = ?'); binds.push(clip(b.job_title, 60)); changed.job_title = true; }
  if (b.permissions !== undefined) {
    if (isOwner) return fail(env, 'المالك عنده كل الصلاحيات', 400);
    const perms = cleanPermissions(b.permissions);
    sets.push('permissions = ?'); binds.push(JSON.stringify(perms)); changed.permissions = perms;
  }
  if (b.active !== undefined) {
    if (isOwner || id === superAdmin.admin_id) return fail(env, 'مينفعش توقف حساب المالك', 400);
    sets.push('active = ?'); binds.push(b.active ? 1 : 0); changed.active = !!b.active;
  }
  if (b.password !== undefined) {
    if (!isStr(b.password, 200) || b.password.length < 8) return fail(env, 'كلمة السر لازم 8 حروف على الأقل', 400);
    const { hash, salt } = await hashPassword(b.password);
    sets.push('password_hash = ?', 'salt = ?'); binds.push(hash, salt); changed.password = true;
  }
  if (!sets.length) return fail(env, 'مفيش تغيير', 400);
  await env.DB.prepare(`UPDATE super_admins SET ${sets.join(', ')} WHERE id = ?`).bind(...binds, id).run();
  // المالك بيغيّر باسورد عضو = استرجاع الحساب: التحقق بخطوتين بيتشال كمان (لو ضيّع الموبايل)، ويفعّله تاني بنفسه
  if (changed.password && id !== superAdmin.admin_id) {
    try {
      await env.DB.batch([
        env.DB.prepare('UPDATE super_admins SET totp_secret = NULL, totp_enabled_at = NULL WHERE id = ?').bind(id),
        env.DB.prepare('DELETE FROM sa_recovery_codes WHERE admin_id = ?').bind(id),
      ]);
      changed.cleared_2fa = true;
    } catch { /* قبل migration 079 */ }
  }
  forgetSuperAdmin(id);
  await audit(env, { action: 'sa_staff_update', entity: 'super_admin', entity_id: id, request, metadata: { by: superAdmin.admin_id, ...changed } });
  return ok(env, { updated: true });
}

// أسماء الفريق (لقوايم التوزيع والفلاتر) — من غير صلاحيات ولا إيميلات
// نقل كل عملاء ومهام موظف (غايب/سايب الشغل) لموظف تاني، أو تحريرهم من غير مسؤول
async function reassignAll({ request, env, params, superAdmin }) {
  const from = toInt(params[0]);
  const b = await safeJson(request);
  if (!from || !b) return fail(env, 'بيانات ناقصة', 400);
  const to = b.to === null || b.to === undefined || b.to === '' ? null : toInt(b.to);
  if (to !== null) {
    if (to === from) return fail(env, 'اختار موظف تاني', 400);
    const ag = await env.DB.prepare('SELECT id FROM super_admins WHERE id = ? AND (active = 1 OR active IS NULL)').bind(to).first();
    if (!ag) return fail(env, 'الموظف مش موجود أو موقوف', 400);
  }
  const offices = await env.DB.prepare('SELECT COUNT(*) AS c FROM office_followup WHERE assigned_to = ?').bind(from).first();
  const tasks = await env.DB.prepare(`SELECT COUNT(*) AS c FROM sa_tasks WHERE assigned_to = ? AND status = 'open'`).bind(from).first();
  await env.DB.batch([
    env.DB.prepare(`UPDATE office_followup SET assigned_to = ?, updated_at = datetime('now') WHERE assigned_to = ?`).bind(to, from),
    to === null
      ? env.DB.prepare(`UPDATE sa_tasks SET status = 'cancelled', done_at = datetime('now') WHERE assigned_to = ? AND status = 'open'`).bind(from)
      : env.DB.prepare(`UPDATE sa_tasks SET assigned_to = ? WHERE assigned_to = ? AND status = 'open'`).bind(to, from),
  ]);
  await audit(env, {
    action: 'sa_reassign', entity: 'super_admin', entity_id: from, request,
    metadata: { by: superAdmin.admin_id, from, to, offices: offices?.c || 0, tasks: tasks?.c || 0 },
  });
  return ok(env, { offices: offices?.c || 0, tasks: tasks?.c || 0 });
}

async function listAgents({ env }) {
  const { results } = await env.DB.prepare(
    `SELECT id, full_name, job_title, role FROM super_admins WHERE active = 1 OR active IS NULL ORDER BY (role = 'owner') DESC, full_name`
  ).all();
  return ok(env, results || []);
}

// ============================================================
// العملاء للمكالمات والمتابعة: كل مكتب بحالته ومين ماسكه وميعاد متابعته
// ============================================================
// الحالة من حالة المكتب الحقيقية (services/subscription-control.js) — نفس تاب «الاشتراكات»
function crmStatus(sf, seg) {
  switch (sf.sub_state) {
    case 'paid': case 'lifetime': return 'subscribed';
    case 'paid_ending': return 'renew_soon';
    case 'paid_expired': return 'lapsed';
    case 'suspended': return 'cancelled';
    case 'trial_expired': return 'expired';
    default: return seg.segment; // في التجربة: مبدأش / وقف / نشيط / بتخلص
  }
}

async function crmList({ env, url, superAdmin }) {
  const scope = officeScope(superAdmin);
  const { results } = await env.DB.prepare(
    `SELECT o.id, COALESCE(o.name_ar, o.name) AS office_name, o.created_at, o.status AS office_status, o.suspended_reason,
            o.signup_source, COALESCE(oset.country, 'EG') AS country,
            s.plan AS sub_plan, s.status AS sub_status, COALESCE(s.amount_paid, 0) AS amount_paid,
            COALESCE(o.trial_ends_at, s.trial_ends_at) AS trial_ends_at, s.expires_at,
            (SELECT full_name FROM users u WHERE u.office_id = o.id AND u.role = 'admin' ORDER BY u.id LIMIT 1) AS owner_name,
            (SELECT phone FROM users u WHERE u.office_id = o.id AND u.role = 'admin' ORDER BY u.id LIMIT 1) AS owner_phone,
            (SELECT email FROM users u WHERE u.office_id = o.id AND u.role = 'admin' ORDER BY u.id LIMIT 1) AS owner_email,
            EXISTS(SELECT 1 FROM cases c WHERE c.office_id = o.id AND c.deleted_at IS NULL) AS has_cases,
            EXISTS(SELECT 1 FROM clients cl WHERE cl.office_id = o.id AND cl.deleted_at IS NULL) AS has_clients,
            (SELECT MAX(a.created_at) FROM audit_log a WHERE a.office_id = o.id) AS last_activity_at,
            ofu.assigned_to, sa.full_name AS assigned_name, ofu.next_followup_at, ofu.last_outcome, ofu.last_contact_at,
            COALESCE(ofu.stopped, 0) AS stopped, ofu.note,
            (SELECT COUNT(*) FROM sa_tasks t WHERE t.office_id = o.id AND t.status = 'open') AS open_tasks
     FROM offices o
     LEFT JOIN subscriptions s ON s.office_id = o.id
     LEFT JOIN office_settings oset ON oset.office_id = o.id
     LEFT JOIN office_followup ofu ON ofu.office_id = o.id
     LEFT JOIN super_admins sa ON sa.id = ofu.assigned_to
     WHERE 1=1${scope.sql}
     ORDER BY o.created_at DESC`
  ).bind(...scope.binds).all();

  const now = new Date(), today = cairoToday(now);
  const f = {
    status: url.searchParams.get('status') || '',
    assigned: url.searchParams.get('assigned') || '',     // '' | me | none | <id>
    due: url.searchParams.get('due') || '',               // '' | due | none
    fresh: url.searchParams.get('new') === '1',            // اتسجّل آخر 7 أيام
    q: (url.searchParams.get('q') || '').trim().toLowerCase(),
    country: url.searchParams.get('country') || '',
  };
  const counts = {};
  const rows = [];
  for (const o of results || []) {
    const seg = classify({ ...o, cases_count: o.has_cases, clients_count: o.has_clients }, now);
    const sf = stateFields({ ...o, plan: o.sub_plan }, now.getTime());
    const status = crmStatus(sf, seg);
    counts[status] = (counts[status] || 0) + 1;
    const due = o.next_followup_at && o.next_followup_at.slice(0, 10) <= today;
    if (f.status && f.status !== status) continue;
    if (f.assigned === 'me' && Number(o.assigned_to) !== superAdmin.admin_id) continue;
    if (f.assigned === 'none' && o.assigned_to) continue;
    if (/^\d+$/.test(f.assigned) && Number(o.assigned_to) !== Number(f.assigned)) continue;
    if (f.due === 'due' && !due) continue;
    if (f.due === 'none' && o.next_followup_at) continue;
    if (f.fresh && seg.days_since > 7) continue;
    if (f.country && o.country !== f.country) continue;
    if (f.q && ![o.office_name, o.owner_name, o.owner_phone].some(v => String(v || '').toLowerCase().includes(f.q))) continue;
    const m = maskContact(superAdmin, o, o.assigned_to);
    rows.push({
      id: o.id, office_name: o.office_name, owner_name: o.owner_name, owner_phone: m.owner_phone, owner_email: m.owner_email,
      contact_hidden: !!m.contact_hidden, country: o.country, created_at: o.created_at,
      sub_plan: o.sub_plan, sub_status: o.sub_status, amount_paid: o.amount_paid,
      trial_ends_at: o.trial_ends_at, expires_at: o.expires_at, last_activity_at: o.last_activity_at,
      used: !!(o.has_cases || o.has_clients),
      status, status_label: CRM_STATUS[status] || status, ...sf,
      days_since: seg.days_since, days_left: seg.days_left,
      assigned_to: o.assigned_to, assigned_name: o.assigned_name,
      next_followup_at: o.next_followup_at, due: !!due,
      last_outcome: o.last_outcome, last_outcome_label: OUTCOMES[o.last_outcome] || null, last_contact_at: o.last_contact_at,
      stopped: !!o.stopped, note: o.note || '', open_tasks: o.open_tasks || 0,
    });
  }
  return ok(env, {
    rows, counts, total: (results || []).length, today,
    statuses: CRM_STATUS, outcomes: OUTCOMES, channels: CHANNELS, kinds: KINDS,
    can: { assign: saCan(superAdmin, 'work.assign'), all: saCan(superAdmin, 'offices.view_all') },
  });
}

// سجل عميل واحد: المكالمات والرسايل والمهام ومين عملها
export async function officeHistory({ env, params, superAdmin }) {
  const id = toInt(params[0]);
  if (!id) return fail(env, 'id غلط', 400);
  if (!(await canSeeOffice(env, superAdmin, id))) return fail(env, 'المكتب مش موجود', 404);
  const [contacts, msgs, tasks, fu] = await Promise.all([
    env.DB.prepare(
      `SELECT c.id, c.channel, c.outcome, c.note, c.next_followup_at, c.created_at, c.agent_id, sa.full_name AS agent_name
       FROM sa_contacts c LEFT JOIN super_admins sa ON sa.id = c.agent_id
       WHERE c.office_id = ? ORDER BY c.id DESC LIMIT 100`
    ).bind(id).all(),
    env.DB.prepare(
      `SELECT f.template_key, f.sent_at, f.sent_by, sa.full_name AS agent_name, t.title
       FROM followup_log f LEFT JOIN super_admins sa ON sa.id = f.sent_by LEFT JOIN followup_templates t ON t.key = f.template_key
       WHERE f.office_id = ? ORDER BY f.id DESC LIMIT 50`
    ).bind(id).all(),
    env.DB.prepare(
      `SELECT t.id, t.kind, t.note, t.due_at, t.status, t.outcome, t.done_at, t.created_at, t.assigned_to,
              a.full_name AS agent_name, b.full_name AS created_by_name
       FROM sa_tasks t LEFT JOIN super_admins a ON a.id = t.assigned_to LEFT JOIN super_admins b ON b.id = t.created_by
       WHERE t.office_id = ? ORDER BY t.id DESC LIMIT 50`
    ).bind(id).all(),
    env.DB.prepare(
      `SELECT f.*, sa.full_name AS assigned_name FROM office_followup f LEFT JOIN super_admins sa ON sa.id = f.assigned_to WHERE f.office_id = ?`
    ).bind(id).first(),
  ]);
  return ok(env, {
    contacts: contacts.results || [], messages: msgs.results || [], tasks: tasks.results || [], followup: fu || null,
    outcomes: OUTCOMES, channels: CHANNELS, kinds: KINDS,
  });
}

// ============================================================
// توزيع الشغل: مجموعة عملاء → موظف واحد أو بالتساوي على كذا موظف
// ============================================================
async function assignWork({ request, env, superAdmin }) {
  const b = await safeJson(request);
  if (!b) return fail(env, 'JSON غلط', 400);
  const officeIds = [...new Set((Array.isArray(b.office_ids) ? b.office_ids : []).map(toInt).filter(Boolean))];
  if (!officeIds.length) return fail(env, 'اختار عملاء الأول', 400);
  if (officeIds.length > 200) return fail(env, 'أقصى حاجة 200 عميل في المرة', 400);

  // إلغاء التوزيع: العملاء يرجعوا من غير مسؤول، ومهامهم المفتوحة تتلغي
  if (b.unassign) {
    const stmts = [];
    for (const oid of officeIds) {
      stmts.push(env.DB.prepare(`UPDATE office_followup SET assigned_to = NULL, updated_at = datetime('now') WHERE office_id = ?`).bind(oid));
      stmts.push(env.DB.prepare(`UPDATE sa_tasks SET status = 'cancelled', done_at = datetime('now') WHERE office_id = ? AND status = 'open'`).bind(oid));
    }
    await env.DB.batch(stmts);
    await audit(env, { action: 'sa_unassign', entity: 'super_admin', entity_id: superAdmin.admin_id, request, metadata: { offices: officeIds.length } });
    return ok(env, { unassigned: officeIds.length });
  }

  const agentIds = [...new Set((Array.isArray(b.agent_ids) ? b.agent_ids : []).map(toInt).filter(Boolean))];
  if (!agentIds.length) return fail(env, 'اختار موظف واحد على الأقل', 400);
  const { results: agents } = await env.DB.prepare(
    `SELECT id FROM super_admins WHERE id IN (${agentIds.map(() => '?').join(',')}) AND (active = 1 OR active IS NULL)`
  ).bind(...agentIds).all();
  const valid = (agents || []).map(a => a.id);
  if (valid.length !== agentIds.length) return fail(env, 'فيه موظف مش موجود أو موقوف', 400);

  const kind = KINDS[b.kind] ? b.kind : 'call';
  const due = isDate(b.due_at) ? b.due_at : cairoToday();
  const note = clip(b.note, 500);
  const createTask = b.create_task !== false;

  // التوزيع بالتساوي (بالدور) على الموظفين المختارين
  const stmts = [];
  const per = {};
  officeIds.forEach((oid, i) => {
    const agent = valid[i % valid.length];
    per[agent] = (per[agent] || 0) + 1;
    stmts.push(env.DB.prepare(
      `INSERT INTO office_followup (office_id, stopped, assigned_to, next_followup_at, updated_at) VALUES (?, 0, ?, ?, datetime('now'))
       ON CONFLICT(office_id) DO UPDATE SET assigned_to = excluded.assigned_to,
         next_followup_at = COALESCE(excluded.next_followup_at, office_followup.next_followup_at), updated_at = excluded.updated_at`
    ).bind(oid, agent, createTask ? due : null));
    // المهام المفتوحة القديمة للعميل تنتقل للمسؤول الجديد
    stmts.push(env.DB.prepare(`UPDATE sa_tasks SET assigned_to = ? WHERE office_id = ? AND status = 'open'`).bind(agent, oid));
    if (createTask) {
      stmts.push(env.DB.prepare(
        `INSERT INTO sa_tasks (office_id, assigned_to, created_by, kind, note, due_at) VALUES (?,?,?,?,?,?)`
      ).bind(oid, agent, superAdmin.admin_id, kind, note, due));
    }
  });
  await env.DB.batch(stmts);
  await audit(env, {
    action: 'sa_assign', entity: 'super_admin', entity_id: superAdmin.admin_id, request,
    metadata: { offices: officeIds.length, per, kind, due, tasks: createTask },
  });
  return ok(env, { assigned: officeIds.length, per });
}

// ============================================================
// المهام: «شغلي النهارده» للموظف، وشغل الفريق للي معاه صلاحية
// ============================================================
async function listTasks({ env, url, superAdmin }) {
  const agentParam = url.searchParams.get('agent') || 'me';
  const status = url.searchParams.get('status') || 'open';
  const due = url.searchParams.get('due') || 'all'; // today (لحد النهارده) | overdue | upcoming | all
  const canOthers = saCan(superAdmin, 'work.assign') || saCan(superAdmin, 'team.monitor');
  let agent = null;
  if (agentParam === 'me') agent = superAdmin.admin_id;
  else if (agentParam === 'all') { if (!canOthers) return fail(env, 'مش عندك صلاحية تشوف شغل الفريق', 403); }
  else {
    agent = toInt(agentParam);
    if (!agent) return fail(env, 'موظف غلط', 400);
    if (agent !== superAdmin.admin_id && !canOthers) return fail(env, 'مش عندك صلاحية تشوف شغل الفريق', 403);
  }
  const today = cairoToday();
  const where = [], binds = [];
  if (agent) { where.push('t.assigned_to = ?'); binds.push(agent); }
  if (['open', 'done', 'cancelled'].includes(status)) { where.push('t.status = ?'); binds.push(status); }
  if (due === 'today') { where.push('t.due_at <= ?'); binds.push(today); }
  else if (due === 'overdue') { where.push('t.due_at < ?'); binds.push(today); }
  else if (due === 'upcoming') { where.push('t.due_at > ?'); binds.push(today); }
  const order = status === 'open' ? 't.due_at ASC, t.id ASC' : 'COALESCE(t.done_at, t.created_at) DESC';
  const { results } = await env.DB.prepare(
    `SELECT t.*, COALESCE(o.name_ar, o.name) AS office_name, a.full_name AS agent_name, cb.full_name AS created_by_name,
            s.status AS sub_status, s.plan AS sub_plan, COALESCE(o.trial_ends_at, s.trial_ends_at) AS trial_ends_at,
            s.expires_at, o.status AS office_status, o.suspended_reason,
            ofu.last_outcome, ofu.last_contact_at, ofu.note AS office_note, COALESCE(oset.country, 'EG') AS country,
            (SELECT full_name FROM users u WHERE u.office_id = t.office_id AND u.role = 'admin' ORDER BY u.id LIMIT 1) AS owner_name,
            (SELECT phone FROM users u WHERE u.office_id = t.office_id AND u.role = 'admin' ORDER BY u.id LIMIT 1) AS owner_phone
     FROM sa_tasks t
     JOIN offices o ON o.id = t.office_id
     LEFT JOIN subscriptions s ON s.office_id = t.office_id
     LEFT JOIN office_followup ofu ON ofu.office_id = t.office_id
     LEFT JOIN office_settings oset ON oset.office_id = t.office_id
     LEFT JOIN super_admins a ON a.id = t.assigned_to
     LEFT JOIN super_admins cb ON cb.id = t.created_by
     ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
     ORDER BY ${order} LIMIT 300`
  ).bind(...binds).all();
  const rows = (results || []).map(t => ({
    ...maskContact(superAdmin, t, t.assigned_to),
    ...stateFields({ ...t, plan: t.sub_plan }),
    overdue: t.status === 'open' && t.due_at < today,
    outcome_label: OUTCOMES[t.outcome] || null, last_outcome_label: OUTCOMES[t.last_outcome] || null,
  }));
  return ok(env, { rows, today, outcomes: OUTCOMES, channels: CHANNELS, kinds: KINDS, can_others: canOthers });
}

async function updateTask({ request, env, params, superAdmin }) {
  const id = toInt(params[0]);
  const b = await safeJson(request);
  if (!id || !b) return fail(env, 'بيانات ناقصة', 400);
  const t = await env.DB.prepare('SELECT * FROM sa_tasks WHERE id = ?').bind(id).first();
  if (!t) return fail(env, 'المهمة مش موجودة', 404);
  const mine = t.assigned_to === superAdmin.admin_id;
  const manager = saCan(superAdmin, 'work.assign');
  if (!mine && !manager) return fail(env, 'المهمة دي مش بتاعتك', 403);
  const sets = [], binds = [];
  if (b.status !== undefined) {
    if (!['open', 'done', 'cancelled'].includes(b.status)) return fail(env, 'حالة غلط', 400);
    sets.push('status = ?', `done_at = ${b.status === 'open' ? 'NULL' : "datetime('now')"}`); binds.push(b.status);
  }
  if (b.due_at !== undefined) {
    if (!isDate(b.due_at)) return fail(env, 'التاريخ غلط', 400);
    sets.push('due_at = ?'); binds.push(b.due_at);
  }
  if (b.note !== undefined) { sets.push('note = ?'); binds.push(clip(b.note, 500)); }
  if (b.assigned_to !== undefined) {
    if (!manager) return fail(env, 'نقل المهمة لموظف تاني محتاج صلاحية توزيع الشغل', 403);
    const ag = await env.DB.prepare('SELECT id FROM super_admins WHERE id = ? AND (active = 1 OR active IS NULL)').bind(toInt(b.assigned_to)).first();
    if (!ag) return fail(env, 'الموظف مش موجود أو موقوف', 400);
    sets.push('assigned_to = ?'); binds.push(ag.id);
  }
  if (!sets.length) return fail(env, 'مفيش تغيير', 400);
  await env.DB.prepare(`UPDATE sa_tasks SET ${sets.join(', ')} WHERE id = ?`).bind(...binds, id).run();
  return ok(env, { updated: true });
}

// ============================================================
// تسجيل تواصل (مكالمة/واتساب/مقابلة) ونتيجته + ميعاد المتابعة الجاية
// ============================================================
async function logContact({ request, env, superAdmin }) {
  const b = await safeJson(request);
  if (!b) return fail(env, 'JSON غلط', 400);
  const officeId = toInt(b.office_id);
  const taskId = toInt(b.task_id) || null;
  if (!officeId) return fail(env, 'العميل مش محدد', 400);
  if (!OUTCOMES[b.outcome]) return fail(env, 'اختار نتيجة التواصل', 400);
  const channel = CHANNELS[b.channel] ? b.channel : 'call';
  const next = b.next_followup_at ? (isDate(b.next_followup_at) ? b.next_followup_at : null) : null;
  if (b.next_followup_at && !next) return fail(env, 'ميعاد المتابعة غلط', 400);

  let task = null;
  if (taskId) {
    task = await env.DB.prepare('SELECT id, office_id, assigned_to, status FROM sa_tasks WHERE id = ?').bind(taskId).first();
    if (!task || task.office_id !== officeId) return fail(env, 'المهمة مش موجودة', 404);
    if (task.assigned_to !== superAdmin.admin_id && !saCan(superAdmin, 'work.assign')) return fail(env, 'المهمة دي مش بتاعتك', 403);
  } else if (!(await canSeeOffice(env, superAdmin, officeId))) {
    return fail(env, 'المكتب مش موجود', 404);
  }
  const note = clip(b.note, 1000);
  const fu = await env.DB.prepare('SELECT assigned_to FROM office_followup WHERE office_id = ?').bind(officeId).first();
  const owner = fu?.assigned_to || superAdmin.admin_id;   // المتابعة الجاية لمسؤول العميل (أو للي سجّل لو مش متوزّع)

  const stmts = [
    env.DB.prepare(
      `INSERT INTO sa_contacts (office_id, agent_id, task_id, channel, outcome, note, next_followup_at) VALUES (?,?,?,?,?,?,?)`
    ).bind(officeId, superAdmin.admin_id, taskId, channel, b.outcome, note, next),
    env.DB.prepare(
      `INSERT INTO office_followup (office_id, stopped, last_outcome, last_contact_at, next_followup_at, updated_at)
       VALUES (?, 0, ?, datetime('now'), ?, datetime('now'))
       ON CONFLICT(office_id) DO UPDATE SET last_outcome = excluded.last_outcome, last_contact_at = excluded.last_contact_at,
         next_followup_at = excluded.next_followup_at, updated_at = excluded.updated_at`
    ).bind(officeId, b.outcome, next),
  ];
  if (task && task.status === 'open' && b.complete_task !== false) {
    stmts.push(env.DB.prepare(`UPDATE sa_tasks SET status = 'done', outcome = ?, done_at = datetime('now') WHERE id = ?`).bind(b.outcome, task.id));
  }
  if (next) {
    const time = /^\d{2}:\d{2}$/.test(b.next_time || '') ? b.next_time : null;
    const label = `${time ? `⏰ ${time} — ` : ''}${b.outcome === 'callback' ? 'يكلّمه تاني' : 'متابعة'}${note ? `: ${note.slice(0, 200)}` : ''}`;
    stmts.push(env.DB.prepare(
      `INSERT INTO sa_tasks (office_id, assigned_to, created_by, kind, note, due_at) VALUES (?, ?, ?, ?, ?, ?)`
    ).bind(officeId, owner, superAdmin.admin_id, ['no_answer', 'busy', 'callback'].includes(b.outcome) ? 'call' : 'followup', label, next));
  }
  await env.DB.batch(stmts);
  return ok(env, { logged: true, next_task: !!next });
}

// ============================================================
// أرقامي النهارده (للموظف نفسه): كله بفهرس agent_id/sent_by/assigned_to
// ============================================================
async function myToday({ env, superAdmin }) {
  const me = superAdmin.admin_id, since = cairoDayStartUtc(), today = cairoToday();
  const [c, m, done, open] = await Promise.all([
    env.DB.prepare('SELECT outcome, COUNT(*) AS n FROM sa_contacts WHERE agent_id = ? AND created_at >= ? GROUP BY outcome').bind(me, since).all(),
    env.DB.prepare('SELECT COUNT(*) AS n FROM followup_log WHERE sent_by = ? AND sent_at >= ?').bind(me, since).first(),
    env.DB.prepare(`SELECT COUNT(*) AS n FROM sa_tasks WHERE assigned_to = ? AND status = 'done' AND done_at >= ?`).bind(me, since).first(),
    env.DB.prepare(
      `SELECT SUM(CASE WHEN due_at < ? THEN 1 ELSE 0 END) AS overdue, SUM(CASE WHEN due_at = ? THEN 1 ELSE 0 END) AS due_today
       FROM sa_tasks WHERE assigned_to = ? AND status = 'open' AND due_at <= ?`
    ).bind(today, today, me, today).first(),
  ]);
  const outcomes = {};
  let contacts = 0;
  for (const r of c.results || []) { outcomes[r.outcome] = r.n; contacts += r.n; }
  return ok(env, {
    today, contacts, outcomes, messages: m?.n || 0, tasks_done: done?.n || 0,
    overdue: open?.overdue || 0, due_today: open?.due_today || 0,
  });
}

// ============================================================
// أداء الفريق: لكل موظف في الفترة (مكالمات، نتايج، رسايل، مهام، اشتراكات)
// ============================================================
async function performance({ env, url }) {
  const days = Math.min(90, Math.max(1, toInt(url.searchParams.get('days')) || 7));
  // «النهارده» = من نص الليل بتوقيت مصر، وغير كده آخر N يوم
  const since = days === 1 ? cairoDayStartUtc() : new Date(Date.now() - days * 86400000).toISOString().slice(0, 19).replace('T', ' ');
  const today = cairoToday();
  const [members, contacts, msgs, done, open, assigned, paid, feed] = await Promise.all([
    env.DB.prepare(`SELECT id, full_name, job_title, role, active, last_login_at FROM super_admins ORDER BY (role = 'owner') DESC, id`).all(),
    env.DB.prepare(`SELECT agent_id, outcome, COUNT(*) AS n FROM sa_contacts WHERE created_at >= ? GROUP BY agent_id, outcome`).bind(since).all(),
    env.DB.prepare(`SELECT sent_by, COUNT(*) AS n FROM followup_log WHERE sent_by IS NOT NULL AND sent_at >= ? GROUP BY sent_by`).bind(since).all(),
    env.DB.prepare(`SELECT assigned_to, COUNT(*) AS n FROM sa_tasks WHERE status = 'done' AND done_at >= ? GROUP BY assigned_to`).bind(since).all(),
    env.DB.prepare(
      `SELECT assigned_to, COUNT(*) AS n, SUM(CASE WHEN due_at < ? THEN 1 ELSE 0 END) AS overdue, SUM(CASE WHEN due_at <= ? THEN 1 ELSE 0 END) AS due_today
       FROM sa_tasks WHERE status = 'open' GROUP BY assigned_to`
    ).bind(today, today).all(),
    env.DB.prepare(`SELECT assigned_to, COUNT(*) AS n FROM office_followup WHERE assigned_to IS NOT NULL GROUP BY assigned_to`).all(),
    env.DB.prepare(
      `SELECT f.assigned_to, COUNT(*) AS n FROM office_followup f JOIN subscriptions s ON s.office_id = f.office_id
       JOIN offices o ON o.id = f.office_id
       WHERE f.assigned_to IS NOT NULL AND o.status = 'active' AND COALESCE(s.amount_paid, 0) > 0 GROUP BY f.assigned_to`
    ).all(),
    env.DB.prepare(
      `SELECT c.id, c.office_id, c.channel, c.outcome, c.note, c.created_at, sa.full_name AS agent_name, COALESCE(o.name_ar, o.name) AS office_name
       FROM sa_contacts c LEFT JOIN super_admins sa ON sa.id = c.agent_id LEFT JOIN offices o ON o.id = c.office_id
       ORDER BY c.id DESC LIMIT 40`
    ).all(),
  ]);
  const by = new Map();
  for (const m of members.results || []) {
    by.set(m.id, {
      id: m.id, full_name: m.full_name, job_title: m.job_title, role: (m.role || 'owner'), active: m.active !== 0, last_login_at: m.last_login_at,
      contacts: 0, outcomes: {}, messages: 0, tasks_done: 0, open: 0, overdue: 0, due_today: 0, assigned: 0, paying: 0,
    });
  }
  const get = (id) => by.get(id);
  for (const r of contacts.results || []) { const a = get(r.agent_id); if (a) { a.contacts += r.n; a.outcomes[r.outcome] = r.n; } }
  for (const r of msgs.results || []) { const a = get(r.sent_by); if (a) a.messages = r.n; }
  for (const r of done.results || []) { const a = get(r.assigned_to); if (a) a.tasks_done = r.n; }
  for (const r of open.results || []) { const a = get(r.assigned_to); if (a) { a.open = r.n; a.overdue = r.overdue || 0; a.due_today = r.due_today || 0; } }
  for (const r of assigned.results || []) { const a = get(r.assigned_to); if (a) a.assigned = r.n; }
  for (const r of paid.results || []) { const a = get(r.assigned_to); if (a) a.paying = r.n; }
  return ok(env, {
    days, agents: [...by.values()],
    feed: (feed.results || []).map(f => ({ ...f, outcome_label: OUTCOMES[f.outcome] || f.outcome, channel_label: CHANNELS[f.channel] || f.channel })),
    outcomes: OUTCOMES,
  });
}

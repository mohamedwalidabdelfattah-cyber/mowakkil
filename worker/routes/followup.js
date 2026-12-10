// worker/routes/followup.js
// متابعة المكاتب اللي في الفترة التجريبية (لوحة مسؤول المنصة)
// النظام بيقسّم المكاتب حسب استخدامها، ويختار الرسالة المناسبة النهارده من القوالب اللي المسؤول بيعدّلها.
// الإرسال نفسه من واتساب المسؤول (رابط wa.me) — مفيش إرسال آلي من رقم شخصي.

import { ok, fail } from '../lib/response.js';
import { toInt, safeJson, isStr } from '../lib/validation.js';
import { SOURCE_LABELS } from '../lib/attribution.js';
import { audit } from '../lib/audit.js';
import { officeScope, canSeeOffice, maskContact } from '../lib/sa-permissions.js';
import { stateFields } from '../services/subscription-control.js';

export const SEGMENTS = {
  not_started: 'مبدأش',
  stalled: 'بدأ ووقف',
  active: 'نشيط',
  ending: 'التجربة بتخلص',
  expired: 'التجربة خلصت',
  // تجديد الاشتراك المدفوع (القوالب لازم تختار الشريحة دي صراحةً — «any» للتجربة بس)
  renew_soon: 'الاشتراك بيخلص',
  renew_lapsed: 'الاشتراك خلص',
};
const RENEW_SEGMENTS = ['renew_soon', 'renew_lapsed'];
const STALL_DAYS = 3;        // من غير أي حركة من كام يوم = وقف
const ENDING_DAYS = 3;       // فاضل كام يوم = بتخلص
const EXPIRED_WINDOW = 30;   // نتابع اللي خلصت تجربته لحد كام يوم
const COOLDOWN_DAYS = 2;     // أقل مدة بين رسالتين لنفس المكتب

export const superadminRoutes = [
  { method: 'GET',    path: '/api/superadmin/followups',                          handler: listFollowups },
  { method: 'POST',   path: /^\/api\/superadmin\/followups\/(\d+)\/sent$/,        handler: markSent },
  { method: 'PATCH',  path: /^\/api\/superadmin\/followups\/(\d+)$/,              handler: updateOfficeFollowup },
  { method: 'GET',    path: '/api/superadmin/followup-templates',                 handler: listTemplates },
  { method: 'POST',   path: '/api/superadmin/followup-templates',                 handler: createTemplate },
  { method: 'PATCH',  path: /^\/api\/superadmin\/followup-templates\/(\d+)$/,     handler: updateTemplate },
  { method: 'DELETE', path: /^\/api\/superadmin\/followup-templates\/(\d+)$/,     handler: deleteTemplate },
  { method: 'GET',    path: '/api/superadmin/signup-sources',                     handler: signupSources },
  { method: 'GET',    path: '/api/superadmin/offices/export',                     handler: exportOffices },
];

// ============================================================
// تصدير المكاتب لفريق التليسيلز: كل مكتب بصاحبه وتليفونه واستخدامه وحالة متابعته
// الفلاتر نفسها بتاعة تاب «المكاتب» (search / plan / status / country).
// كل عدّ بـ GROUP BY مرة واحدة بدل استعلام لكل مكتب، عشان القراءة تفضل على قد عدد الصفوف.
// ============================================================
async function exportOffices({ env, url, request, superAdmin }) {
  const search = (url.searchParams.get('search') || '').trim();
  const plan = url.searchParams.get('plan');
  const status = url.searchParams.get('status');
  const country = url.searchParams.get('country');

  let q = `SELECT o.id, o.name, o.name_ar, o.created_at, o.status AS office_status,
            o.signup_source, o.signup_campaign,
            COALESCE(oset.country, 'EG') AS country, oset.phone AS office_phone, oset.email AS office_email,
            s.plan AS sub_plan, s.status AS sub_status, COALESCE(s.amount_paid, 0) AS amount_paid,
            COALESCE(s.trial_ends_at, o.trial_ends_at) AS trial_ends_at, s.expires_at,
            u.full_name AS owner_name, u.phone AS owner_phone, u.email AS owner_email,
            COALESCE(uc.users_count, 0) AS users_count, uc.last_login_at,
            COALESCE(cc.n, 0) AS cases_count, COALESCE(cl.n, 0) AS clients_count,
            a.last_activity_at,
            COALESCE(fl.n, 0) AS sent_count, fl.last_sent_at,
            COALESCE(of.stopped, 0) AS stopped, of.note, of.assigned_to
     FROM offices o
     LEFT JOIN subscriptions s ON s.office_id = o.id
     LEFT JOIN office_settings oset ON oset.office_id = o.id
     LEFT JOIN (SELECT office_id, MIN(id) AS id FROM users WHERE role = 'admin' GROUP BY office_id) ow ON ow.office_id = o.id
     LEFT JOIN users u ON u.id = ow.id
     LEFT JOIN (SELECT office_id, COUNT(*) AS users_count, MAX(last_login_at) AS last_login_at FROM users GROUP BY office_id) uc ON uc.office_id = o.id
     LEFT JOIN (SELECT office_id, COUNT(*) AS n FROM cases WHERE deleted_at IS NULL GROUP BY office_id) cc ON cc.office_id = o.id
     LEFT JOIN (SELECT office_id, COUNT(*) AS n FROM clients WHERE deleted_at IS NULL GROUP BY office_id) cl ON cl.office_id = o.id
     LEFT JOIN (SELECT office_id, MAX(created_at) AS last_activity_at FROM audit_log WHERE office_id IS NOT NULL GROUP BY office_id) a ON a.office_id = o.id
     LEFT JOIN (SELECT office_id, COUNT(*) AS n, MAX(sent_at) AS last_sent_at FROM followup_log GROUP BY office_id) fl ON fl.office_id = o.id
     LEFT JOIN office_followup of ON of.office_id = o.id
     WHERE 1=1`;
  const scope = officeScope(superAdmin);
  q += scope.sql;
  const binds = [...scope.binds];
  if (search) { q += ` AND (o.name LIKE ? OR o.name_ar LIKE ?)`; binds.push(`%${search}%`, `%${search}%`); }
  if (plan)   { q += ` AND s.plan = ?`;   binds.push(plan); }
  if (status) { q += ` AND s.status = ?`; binds.push(status); }
  if (country === 'SA' || country === 'EG') { q += ` AND COALESCE(oset.country, 'EG') = ?`; binds.push(country); }
  q += ` ORDER BY o.created_at DESC`;

  const { results } = await env.DB.prepare(q).bind(...binds).all();
  const now = new Date();
  const rows = (results || []).map(o => {
    const seg = classify(o, now);
    // التقسيم (مبدأش/وقف/نشيط…) معناه للتجربة بس؛ المشترك بنقول حالته من الاشتراك
    const inTrial = ['trial', 'expired'].includes(o.sub_status || o.office_status);
    return {
      ...maskContact(superAdmin, o, o.assigned_to),
      segment: inTrial ? seg.segment : null,
      segment_label: inTrial ? SEGMENTS[seg.segment] : null,
      days_since_signup: seg.days_since,
      days_left: o.sub_status === 'trial' ? seg.days_left : null,
      source_label: o.signup_source ? (SOURCE_LABELS[o.signup_source] || o.signup_source) : null,
      stopped: !!o.stopped,
    };
  });

  // تصدير بيانات تواصل → يتسجّل مين صدّر وإمتى وبأي فلاتر
  await audit(env, {
    action: 'offices_export', entity: 'super_admin', entity_id: superAdmin?.admin_id ?? null,
    metadata: { count: rows.length, search: search || undefined, plan: plan || undefined, status: status || undefined, country: country || undefined },
    request,
  });
  return ok(env, { rows, exported_at: now.toISOString() });
}

// ============================================================
// مصادر التسجيل: كل مصدر/حملة/إعلان جاب كام تسجيل، وكام منهم بدأ يستخدم، وكام اشترك
// ============================================================
async function signupSources({ env, url }) {
  const daysParam = url.searchParams.get('days');
  const days = daysParam === 'all' ? null : Math.min(365, Math.max(1, toInt(daysParam) || 30));
  const { results } = await env.DB.prepare(
    `SELECT o.id, o.created_at, o.signup_source, o.signup_medium, o.signup_campaign, o.signup_content,
            s.status AS sub_status, s.plan AS sub_plan, COALESCE(s.amount_paid, 0) AS amount_paid,
            (SELECT COUNT(*) FROM cases c WHERE c.office_id = o.id AND c.deleted_at IS NULL) AS cases_count,
            (SELECT COUNT(*) FROM clients cl WHERE cl.office_id = o.id AND cl.deleted_at IS NULL) AS clients_count
     FROM offices o LEFT JOIN subscriptions s ON s.office_id = o.id
     ${days ? `WHERE o.created_at >= datetime('now', ?)` : ''}
     ORDER BY o.created_at DESC`
  ).bind(...(days ? [`-${days} days`] : [])).all();

  const bump = (map, key, base, o) => {
    if (!map.has(key)) map.set(key, { ...base, signups: 0, started: 0, paid: 0 });
    const r = map.get(key);
    r.signups++;
    if ((o.cases_count || 0) + (o.clients_count || 0) > 0) r.started++;
    // اشترك = دفع فعلاً (طلب دفع اتقبل) — مش باقة اتفعّلت هدية أو تجربة من السوبر أدمن
    if ((o.amount_paid || 0) > 0) r.paid++;
  };
  const bySource = new Map(), byCampaign = new Map();
  for (const o of results || []) {
    const src = o.signup_source || 'untracked';
    bump(bySource, src, { source: src, label: SOURCE_LABELS[src] || (src === 'untracked' ? 'قبل تفعيل التتبع' : src) }, o);
    if (o.signup_campaign || o.signup_content) {
      const k = `${src}|${o.signup_campaign || ''}|${o.signup_content || ''}`;
      bump(byCampaign, k, { source: src, label: SOURCE_LABELS[src] || src, campaign: o.signup_campaign, content: o.signup_content }, o);
    }
  }
  const sort = (m) => [...m.values()].sort((a, b) => b.signups - a.signups);
  const total = (results || []).length;
  return ok(env, { days: days || 'all', total, by_source: sort(bySource), by_campaign: sort(byCampaign) });
}

// تواريخ D1 بتتخزن 'YYYY-MM-DD HH:MM:SS' (UTC) أو ISO
function parseDate(s) {
  if (!s) return null;
  const str = String(s);
  const d = new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(str) ? str : str.replace(' ', 'T') + 'Z');
  return isNaN(d) ? null : d;
}
const DAY = 86400000;

export function classify(o, now = new Date()) {
  const created = parseDate(o.created_at) || now;
  const trialEnd = parseDate(o.trial_ends_at);
  const lastAct = parseDate(o.last_activity_at);
  const daysSince = Math.max(0, Math.floor((now - created) / DAY));
  const daysLeft = trialEnd ? Math.ceil((trialEnd - now) / DAY) : null;
  const used = (o.cases_count || 0) + (o.clients_count || 0) > 0;
  let segment;
  if (daysLeft != null && daysLeft <= 0) segment = 'expired';
  else if (daysLeft != null && daysLeft <= ENDING_DAYS) segment = 'ending';
  else if (!used) segment = 'not_started';
  else if (!lastAct || (now - lastAct) / DAY >= STALL_DAYS) segment = 'stalled';
  else segment = 'active';
  return { segment, days_since: daysSince, days_left: daysLeft };
}

export function pickTemplate(templates, office, seg, now = new Date()) {
  if (office.stopped) return { due: null, reason: 'stopped' };
  const lastSent = parseDate(office.last_sent_at);
  if (lastSent && (now - lastSent) / DAY < COOLDOWN_DAYS) return { due: null, reason: 'cooldown' };
  const sent = new Set(String(office.sent_keys || '').split(',').filter(Boolean));
  const due = templates.find(t => t.active
    && !sent.has(t.key)
    && seg.days_since >= (t.min_day || 0)
    && ((t.segments === 'any' && !RENEW_SEGMENTS.includes(seg.segment)) || String(t.segments).split(',').map(x => x.trim()).includes(seg.segment)));
  return { due: due || null, reason: due ? 'due' : 'done' };
}

async function listFollowups({ env, superAdmin }) {
  const scope = officeScope(superAdmin);
  const { results: offices } = await env.DB.prepare(
    `SELECT o.id, COALESCE(o.name_ar, o.name) AS office_name, o.created_at, o.signup_source, o.signup_campaign, COALESCE(oset.country, 'EG') AS country,
            COALESCE(o.trial_ends_at, s.trial_ends_at) AS trial_ends_at,
            s.status AS sub_status, s.plan AS sub_plan, s.expires_at, o.status AS office_status, o.suspended_reason,
            (SELECT full_name FROM users u WHERE u.office_id = o.id AND u.role = 'admin' ORDER BY u.id LIMIT 1) AS owner_name,
            (SELECT phone FROM users u WHERE u.office_id = o.id AND u.role = 'admin' ORDER BY u.id LIMIT 1) AS owner_phone,
            (SELECT COUNT(*) FROM cases c WHERE c.office_id = o.id AND c.deleted_at IS NULL) AS cases_count,
            (SELECT COUNT(*) FROM clients cl WHERE cl.office_id = o.id AND cl.deleted_at IS NULL) AS clients_count,
            (SELECT MAX(a.created_at) FROM audit_log a WHERE a.office_id = o.id) AS last_activity_at,
            (SELECT MAX(f.sent_at) FROM followup_log f WHERE f.office_id = o.id) AS last_sent_at,
            (SELECT GROUP_CONCAT(f.template_key) FROM followup_log f WHERE f.office_id = o.id) AS sent_keys,
            (SELECT GROUP_CONCAT(f.template_key || '@' || f.sent_at) FROM followup_log f WHERE f.office_id = o.id) AS sent_log,
            (SELECT COUNT(*) FROM followup_log f WHERE f.office_id = o.id) AS sent_count,
            COALESCE(of.stopped, 0) AS stopped, of.note, of.assigned_to
     FROM offices o
     LEFT JOIN subscriptions s ON s.office_id = o.id
     LEFT JOIN office_followup of ON of.office_id = o.id
     LEFT JOIN office_settings oset ON oset.office_id = o.id
     -- التجربة (والمقفول بسبب نهايتها) + المشتركين (رسايل التجديد) — الحالة من offices مش من subscriptions
     WHERE (o.status IN ('trial', 'active') OR (o.status = 'suspended' AND (o.suspended_reason LIKE '%التجربة%' OR o.suspended_reason LIKE '%الاشتراك%')))${scope.sql}
     ORDER BY o.created_at DESC`
  ).bind(...scope.binds).all();
  const { results: templates } = await env.DB.prepare(
    'SELECT * FROM followup_templates ORDER BY sort, id'
  ).all();

  const now = new Date();
  const items = [];
  // قوالب التجديد (مختار فيها شريحة تجديد) — بتتبعت مرة في كل دورة اشتراك
  const renewKeys = new Set((templates || []).filter(t => String(t.segments).split(',').some(x => RENEW_SEGMENTS.includes(x.trim()))).map(t => t.key));
  for (const o of offices || []) {
    const sf = stateFields({ ...o, plan: o.sub_plan }, now.getTime());
    let seg;
    if (sf.sub_state === 'paid_ending' || sf.sub_state === 'paid_expired') {
      // تجديد: الأيام لحد نهاية الاشتراك المدفوع
      seg = { ...classify(o, now), segment: sf.sub_state === 'paid_ending' ? 'renew_soon' : 'renew_lapsed', days_left: sf.sub_days };
      if (seg.segment === 'renew_lapsed' && -(sf.sub_days || 0) > EXPIRED_WINDOW) continue;
    } else if (sf.sub_state.startsWith('trial')) {
      seg = classify(o, now);
      if (sf.sub_state === 'trial_expired') seg.segment = 'expired';
      // اللي خلصت تجربته من زمان مش بنتابعه
      if (seg.segment === 'expired' && seg.days_left != null && -seg.days_left > EXPIRED_WINDOW) continue;
    } else continue; // مشترك ولسه بدري / مدى الحياة / موقوف من الإدارة
    // رسايل التجديد: اللي اتبعت في دورة اشتراك قديمة ما يمنعش نفس الرسالة الدورة دي
    let sentKeys = o.sent_keys;
    if (RENEW_SEGMENTS.includes(seg.segment) && sf.sub_end) {
      const cycle = new Date(sf.sub_end).getTime() - 20 * DAY;
      sentKeys = String(o.sent_log || '').split(',').filter(Boolean).map(x => x.split('@'))
        .filter(([k, at]) => !renewKeys.has(k) || (parseDate(at)?.getTime() || 0) >= cycle)
        .map(([k]) => k).join(',');
    }
    const pick = pickTemplate(templates || [], { ...o, sent_keys: sentKeys }, seg, now);
    const m = maskContact(superAdmin, o, o.assigned_to);
    items.push({
      office_id: o.id, office_name: o.office_name, owner_name: o.owner_name, owner_phone: m.owner_phone, contact_hidden: !!m.contact_hidden,
      created_at: o.created_at, trial_ends_at: o.trial_ends_at, last_activity_at: o.last_activity_at,
      cases_count: o.cases_count, clients_count: o.clients_count,
      sent_count: o.sent_count, last_sent_at: o.last_sent_at, sent_keys: o.sent_keys ? String(o.sent_keys).split(',') : [],
      stopped: !!o.stopped, note: o.note || '',
      country: o.country || 'EG',
      source: o.signup_source || null, source_label: o.signup_source ? (SOURCE_LABELS[o.signup_source] || o.signup_source) : null, campaign: o.signup_campaign || null,
      ...seg, ...sf,
      due_key: pick.due?.key || null, status: pick.reason,
    });
  }
  const counts = {};
  for (const i of items) counts[i.segment] = (counts[i.segment] || 0) + 1;
  return ok(env, {
    items, templates: templates || [], segments: SEGMENTS, counts,
    due_today: items.filter(i => i.status === 'due' && i.owner_phone).length,
  });
}

async function markSent({ request, env, params, superAdmin }) {
  const officeId = toInt(params[0]);
  const b = await safeJson(request);
  const key = String(b?.template_key || '').trim();
  if (!officeId || !key) return fail(env, 'بيانات ناقصة', 400);
  if (!(await canSeeOffice(env, superAdmin, officeId))) return fail(env, 'المكتب مش موجود', 404);
  const t = await env.DB.prepare('SELECT id FROM followup_templates WHERE key = ?').bind(key).first();
  if (!t) return fail(env, 'الرسالة مش موجودة', 404);
  await env.DB.batch([
    env.DB.prepare('INSERT INTO followup_log (office_id, template_key, sent_by) VALUES (?, ?, ?)').bind(officeId, key, superAdmin.admin_id),
    env.DB.prepare(
      `INSERT INTO office_followup (office_id, stopped, last_contact_at, updated_at) VALUES (?, 0, datetime('now'), datetime('now'))
       ON CONFLICT(office_id) DO UPDATE SET last_contact_at = excluded.last_contact_at, updated_at = excluded.updated_at`
    ).bind(officeId),
  ]);
  return ok(env, { logged: true });
}

async function updateOfficeFollowup({ request, env, params, superAdmin }) {
  const officeId = toInt(params[0]);
  const b = await safeJson(request);
  if (!officeId || !b) return fail(env, 'بيانات ناقصة', 400);
  if (!(await canSeeOffice(env, superAdmin, officeId))) return fail(env, 'المكتب مش موجود', 404);
  const cur = await env.DB.prepare('SELECT stopped, note FROM office_followup WHERE office_id = ?').bind(officeId).first();
  const stopped = b.stopped !== undefined ? (b.stopped ? 1 : 0) : (cur?.stopped || 0);
  const note = b.note !== undefined ? String(b.note || '').slice(0, 1000) : (cur?.note || null);
  await env.DB.prepare(
    `INSERT INTO office_followup (office_id, stopped, note, updated_at) VALUES (?, ?, ?, datetime('now'))
     ON CONFLICT(office_id) DO UPDATE SET stopped = excluded.stopped, note = excluded.note, updated_at = excluded.updated_at`
  ).bind(officeId, stopped, note).run();
  return ok(env, { updated: true });
}

// ============================================================
// القوالب
// ============================================================
async function listTemplates({ env }) {
  const { results } = await env.DB.prepare('SELECT * FROM followup_templates ORDER BY sort, id').all();
  return ok(env, { templates: results || [], segments: SEGMENTS });
}

function cleanTemplate(b, partial = false) {
  const out = {};
  if (!partial || b.title !== undefined) {
    const title = String(b.title || '').trim();
    if (!isStr(title, 80) || title.length < 2) return { error: 'اكتب اسم للرسالة' };
    out.title = title;
  }
  if (!partial || b.body !== undefined) {
    const body = String(b.body || '').trim();
    if (body.length < 5) return { error: 'نص الرسالة قصير قوي' };
    if (body.length > 3000) return { error: 'نص الرسالة طويل قوي (أقصى حاجة 3000 حرف)' };
    out.body = body;
  }
  if (!partial || b.segments !== undefined) {
    const list = Array.isArray(b.segments) ? b.segments : String(b.segments || 'any').split(',');
    const segs = list.map(s => String(s).trim()).filter(s => s === 'any' || SEGMENTS[s]);
    out.segments = !segs.length || segs.includes('any') ? 'any' : [...new Set(segs)].join(',');
  }
  if (!partial || b.min_day !== undefined) {
    const d = toInt(b.min_day);
    out.min_day = Math.min(60, Math.max(0, Number.isFinite(d) ? d : 0));
  }
  if (b.active !== undefined) out.active = b.active ? 1 : 0;
  if (b.sort !== undefined) out.sort = toInt(b.sort) || 0;
  return { out };
}

async function createTemplate({ request, env }) {
  const b = await safeJson(request);
  if (!b) return fail(env, 'بيانات ناقصة', 400);
  const { out, error } = cleanTemplate(b);
  if (error) return fail(env, error, 400);
  const key = 'custom_' + Date.now().toString(36);
  const max = await env.DB.prepare('SELECT COALESCE(MAX(sort), 0) AS m FROM followup_templates').first();
  const r = await env.DB.prepare(
    `INSERT INTO followup_templates (key, title, segments, min_day, body, active, sort) VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).bind(key, out.title, out.segments, out.min_day, out.body, out.active ?? 1, out.sort ?? (max.m + 10)).run();
  return ok(env, { id: r.meta.last_row_id, key }, 201);
}

async function updateTemplate({ request, env, params }) {
  const id = toInt(params[0]);
  const b = await safeJson(request);
  if (!id || !b) return fail(env, 'بيانات ناقصة', 400);
  const { out, error } = cleanTemplate(b, true);
  if (error) return fail(env, error, 400);
  const keys = Object.keys(out);
  if (!keys.length) return fail(env, 'مفيش تغييرات', 400);
  const r = await env.DB.prepare(
    `UPDATE followup_templates SET ${keys.map(k => `${k} = ?`).join(', ')}, updated_at = datetime('now') WHERE id = ?`
  ).bind(...keys.map(k => out[k]), id).run();
  if (!r.meta.changes) return fail(env, 'الرسالة مش موجودة', 404);
  return ok(env, { updated: true });
}

async function deleteTemplate({ env, params }) {
  const id = toInt(params[0]);
  const r = await env.DB.prepare('DELETE FROM followup_templates WHERE id = ?').bind(id).run();
  if (!r.meta.changes) return fail(env, 'الرسالة مش موجودة', 404);
  return ok(env, { deleted: true });
}

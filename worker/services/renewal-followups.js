// worker/services/renewal-followups.js
// 🔔 متابعة التجديد للفريق: مهام تلقائية في «شغلي» قبل نهاية الباقة وبعدها لحد ما العميل يجدّد.
// - كل مرحلة بتتولّد مرة واحدة لكل مكتب لكل تاريخ نهاية (جدول sa_renewal_log).
// - بتتولّد المرحلة الأحدث بس (مش كل اللي فاتت) والقديمة المفتوحة بتتقفل «اتحلّت بمرحلة أحدث».
// - بتروح للمسؤول عن المكتب، ولو مفيش: لأقل موظف عنده شغل مفتوح (وإلا المالك).
// - لو العميل جدّد (تاريخ النهاية اتغيّر/بقى بعيد) المهام التلقائية المفتوحة بتتقفل لوحدها.
// - بعد النهاية: المتابعة بتكمّل على فترات (+3 / +7 / +14 / +30 يوم) وبتقف لو العميل قال «مش مهتم».

import { isLifetime } from './subscription-control.js';
import { loadNotifySettings } from '../lib/renewal-settings.js';

const DAY = 86400000;
const AUTO = '🔔 ';
const ms = (d) => { const t = d ? new Date(d).getTime() : NaN; return Number.isFinite(t) ? t : null; };
const cairoDay = (t) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(t));

// left = كام يوم فاضل لحد النهاية وقت المرحلة (سالب = بعد النهاية)
export const RENEWAL_STEPS = {
  paid: [
    { id: 'p3',   left: 3,   kind: 'whatsapp', note: 'اشتراكه بيخلص بعد 3 أيام — ابعتله رسالة تذكير بالتجديد' },
    { id: 'p1',   left: 1,   kind: 'call',     note: 'اشتراكه بيخلص بكرة — كلّمه وساعده يجدّد' },
    { id: 'p0',   left: 0,   kind: 'call',     note: 'اشتراكه خلص النهارده — اتصل بيه وشوف إيه اللي مانعه من التجديد' },
    { id: 'pm3',  left: -3,  kind: 'whatsapp', note: 'خلص من 3 أيام ولسه مجدّدش — ابعتله رسالة وطمّنه إن بياناته محفوظة' },
    { id: 'pm7',  left: -7,  kind: 'call',     note: 'خلص من أسبوع — مكالمة متابعة: في مشكلة؟ محتاج عرض أو مساعدة؟' },
    { id: 'pm14', left: -14, kind: 'whatsapp', note: 'خلص من أسبوعين — رسالة تانية مع تذكير بقيمة الخدمة' },
    { id: 'pm30', left: -30, kind: 'call',     note: 'آخر محاولة (شهر من الانتهاء) — اعرف السبب وسجّله' },
  ],
  trial: [
    { id: 't3',   left: 3,   kind: 'whatsapp', note: 'تجربته بتخلص بعد 3 أيام — ابعتله رسالة وساعده يختار الباقة' },
    { id: 't1',   left: 1,   kind: 'call',     note: 'تجربته بتخلص بكرة — كلّمه واعرف رأيه وفعّل اشتراكه' },
    { id: 't0',   left: 0,   kind: 'call',     note: 'تجربته خلصت النهارده — اتصل بيه قبل ما يبرد' },
    { id: 'tm2',  left: -2,  kind: 'whatsapp', note: 'خلصت تجربته من يومين — ابعتله رسالة تذكير' },
    { id: 'tm5',  left: -5,  kind: 'call',     note: 'خلصت تجربته من 5 أيام — مكالمة متابعة' },
    { id: 'tm10', left: -10, kind: 'whatsapp', note: 'آخر رسالة بعد التجربة — عرض/سؤال عن سبب التوقف' },
  ],
};
const FRESH = 3; // المرحلة بتتولّد لو لسه في حدود 3 أيام من ميعادها (عشان أول تشغيل ما يغرقش الفريق بالقديم)

export function pickStep(kind, daysLeft) {
  const list = RENEWAL_STEPS[kind] || [];
  let hit = null;
  for (const s of list) if (daysLeft <= s.left) hit = s;      // الأحدث اللي وصلنالها
  if (!hit || daysLeft < hit.left - FRESH) return null;      // فاتت بزيادة → مالهاش لازمة
  return hit;
}

async function pickAgent(env, officeId, assigned) {
  if (assigned) {
    const a = await env.DB.prepare('SELECT id FROM super_admins WHERE id = ? AND (active = 1 OR active IS NULL)').bind(assigned).first();
    if (a) return a.id;
  }
  const { results } = await env.DB.prepare(
    `SELECT a.id, (SELECT COUNT(*) FROM sa_tasks t WHERE t.assigned_to = a.id AND t.status = 'open') AS n
     FROM super_admins a WHERE (a.active = 1 OR a.active IS NULL) AND COALESCE(a.role, 'owner') != 'owner' ORDER BY n, a.id LIMIT 1`
  ).all();
  if (results?.[0]) return results[0].id;
  const o = await env.DB.prepare(`SELECT id FROM super_admins WHERE (active = 1 OR active IS NULL) ORDER BY (COALESCE(role,'owner') = 'owner') DESC, id LIMIT 1`).first();
  return o?.id || null;
}

export async function runRenewalTasks(env, { now = Date.now() } = {}) {
  const out = { created: 0, closed: 0, skipped: 0 };
  const NS = await loadNotifySettings(env);
  if (!NS.team.enabled) return { ...out, disabled: true };
  const { results } = await env.DB.prepare(
    `SELECT o.id, o.status AS office_status, o.trial_ends_at, o.suspended_reason, s.plan, s.expires_at,
            f.assigned_to, COALESCE(f.stopped, 0) AS stopped,
            (SELECT outcome FROM sa_contacts c WHERE c.office_id = o.id ORDER BY c.id DESC LIMIT 1) AS last_outcome
     FROM offices o LEFT JOIN subscriptions s ON s.office_id = o.id LEFT JOIN office_followup f ON f.office_id = o.id`
  ).all();
  const today = cairoDay(now);
  const calm = [];

  for (const r of results || []) {
    const why = r.suspended_reason || '';
    const trialish = r.office_status === 'trial' || (r.office_status === 'suspended' && /التجربة/.test(why));
    const paidish = r.office_status === 'active' || (r.office_status === 'suspended' && /الاشتراك/.test(why));
    let kind = null, end = null;
    if (trialish && r.trial_ends_at) { kind = 'trial'; end = ms(r.trial_ends_at); }
    else if (paidish && !isLifetime(r.plan) && r.expires_at) { kind = 'paid'; end = ms(r.expires_at); }

    const daysLeft = end === null ? null : Math.ceil((end - now) / DAY);
    // العميل جدّد (أو بقى بعيد/مدى الحياة/اتوقف من الإدارة): مهامه التلقائية بتتقفل في الآخر
    if (kind === null || daysLeft > 3) { calm.push(r.id); continue; }
    if (r.stopped) { out.skipped++; continue; }
    const step = pickStep(kind, daysLeft);
    if (!step || NS.team.steps[step.id] === false) continue;
    // بعد النهاية: لو العميل قال «مش مهتم» نبطّل المتابعة
    if (daysLeft <= 0 && r.last_outcome === 'not_interested') { out.skipped++; continue; }
    const endDate = new Date(end).toISOString().slice(0, 10);
    const done = await env.DB.prepare('SELECT 1 FROM sa_renewal_log WHERE office_id = ? AND step = ? AND end_date = ?').bind(r.id, step.id, endDate).first();
    if (done) continue;
    const agent = await pickAgent(env, r.id, r.assigned_to);
    if (!agent) { out.skipped++; continue; }
    // المراحل الأقدم المفتوحة لنفس المكتب بتتقفل (اتحلّت بمرحلة أحدث)
    const sup = await env.DB.prepare(`UPDATE sa_tasks SET status = 'cancelled', outcome = 'اتحلّت بمرحلة أحدث', done_at = datetime('now') WHERE office_id = ? AND status = 'open' AND note LIKE ?`).bind(r.id, AUTO + '%').run();
    out.closed += sup.meta?.changes || 0;
    const t = await env.DB.prepare(`INSERT INTO sa_tasks (office_id, assigned_to, created_by, kind, note, due_at) VALUES (?,?,NULL,?,?,?)`)
      .bind(r.id, agent, step.kind, AUTO + step.note, today).run();
    await env.DB.prepare('INSERT OR IGNORE INTO sa_renewal_log (office_id, step, end_date, task_id) VALUES (?,?,?,?)').bind(r.id, step.id, endDate, t.meta.last_row_id).run();
    await env.DB.prepare(`UPDATE office_followup SET next_followup_at = ?, updated_at = datetime('now') WHERE office_id = ?`).bind(today, r.id).run().catch(() => {});
    out.created++;
  }
  // العملاء اللي جدّدوا / بعاد / مدى الحياة / موقوفين من الإدارة: نقفل مهامهم التلقائية المفتوحة (مرة واحدة بالجملة)
  for (let i = 0; i < calm.length; i += 80) {
    const part = calm.slice(i, i + 80);
    const c = await env.DB.prepare(`UPDATE sa_tasks SET status = 'cancelled', outcome = 'العميل جدّد أو اتغيّرت حالته', done_at = datetime('now') WHERE status = 'open' AND note LIKE ? AND office_id IN (${part.map(() => '?').join(',')})`).bind(AUTO + '%', ...part).run();
    out.closed += c.meta?.changes || 0;
  }
  return out;
}

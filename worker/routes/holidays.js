// worker/routes/holidays.js
// عطلات المكتب + أيام الإجازة الأسبوعية — بتستخدمها حاسبة مواعيد الطعن (م 18 مرافعات: آخر يوم عطلة → أول يوم عمل).
// القراءة لأي حد شايف القضايا؛ التعديل لصاحب صلاحية «إعدادات المكتب».
import { ok, fail } from '../lib/response.js';
import { audit } from '../lib/audit.js';
import { isStr, toInt, safeJson } from '../lib/validation.js';
import { isISODate } from '../../web/js/appeal-deadlines.js';
import { suggestHolidays, parseWeekend, HOLIDAY_KINDS } from '../../web/js/holidays.js';

export const routes = [
  { method: 'GET',    path: '/api/holidays',                 handler: list },
  { method: 'POST',   path: '/api/holidays',                 handler: add },
  { method: 'POST',   path: '/api/holidays/suggest',         handler: suggest },
  { method: 'PATCH',  path: '/api/holidays/weekend',         handler: setWeekend },
  { method: 'PATCH',  path: /^\/api\/holidays\/(\d+)$/,      handler: update },
  { method: 'DELETE', path: /^\/api\/holidays\/(\d+)$/,      handler: remove },
];

/** تقويم المكتب للحاسبة: { weekend: [5,…], holidays: [{date,label}] } */
export async function officeCalendar(env, officeId) {
  let weekend = [5];
  let holidays = [];
  try {
    const s = await env.DB.prepare('SELECT weekend_days FROM office_settings WHERE office_id = ?').bind(officeId).first();
    weekend = parseWeekend(s?.weekend_days);
  } catch { /* العمود لسه مش موجود (قبل migration 072) */ }
  try {
    const { results } = await env.DB.prepare('SELECT date, label FROM office_holidays WHERE office_id = ? ORDER BY date LIMIT 2000').bind(officeId).all();
    holidays = results || [];
  } catch { /* الجدول لسه مش موجود */ }
  return { weekend, holidays };
}

async function list({ env, officeId }) {
  const cal = await officeCalendar(env, officeId);
  let rows = [];
  try {
    const { results } = await env.DB.prepare('SELECT id, date, label, kind, approx FROM office_holidays WHERE office_id = ? ORDER BY date LIMIT 2000').bind(officeId).all();
    rows = results || [];
  } catch {}
  return ok(env, { weekend: cal.weekend, holidays: rows });
}

function readOne(b) {
  if (!isISODate(b.date)) return { error: 'اكتب التاريخ' };
  const label = isStr(b.label, 120) ? b.label.trim() : '';
  if (!label) return { error: 'اكتب اسم العطلة' };
  const kind = HOLIDAY_KINDS[b.kind] ? b.kind : 'official';
  return { date: b.date, label, kind };
}

async function add({ request, env, officeId, authUser }) {
  const b = await safeJson(request);
  if (!b) return fail(env, 'بيانات غير صالحة', 400);
  const r = readOne(b);
  if (r.error) return fail(env, r.error, 400);
  const ins = await env.DB.prepare(
    `INSERT INTO office_holidays (office_id, date, label, kind, approx, created_by) VALUES (?,?,?,?,0,?)
     ON CONFLICT (office_id, date) DO UPDATE SET label = excluded.label, kind = excluded.kind, approx = 0`
  ).bind(officeId, r.date, r.label, r.kind, authUser.user_id).run();
  await audit(env, { office_id: officeId, user_id: authUser.user_id, action: 'create', entity: 'holiday', entity_id: ins.meta.last_row_id, request });
  return ok(env, { saved: true }, 201);
}

// يضيف اقتراح سنة (الهجري التقريبي + شم النسيم) — اللي المكتب كتبه بإيده ما بيتغيرش
async function suggest({ request, env, officeId, authUser }) {
  const b = (await safeJson(request)) || {};
  const year = toInt(b.year);
  const list = suggestHolidays(year);
  if (!list.length) return fail(env, 'اختار سنة من 2000 لـ 2099', 400);
  let added = 0;
  for (const h of list) {
    const r = await env.DB.prepare(
      `INSERT OR IGNORE INTO office_holidays (office_id, date, label, kind, approx, created_by) VALUES (?,?,?,?,?,?)`
    ).bind(officeId, h.date, h.label, h.kind, h.approx ? 1 : 0, authUser.user_id).run();
    added += r.meta.changes || 0;
  }
  await audit(env, { office_id: officeId, user_id: authUser.user_id, action: 'create', entity: 'holiday', entity_id: year, request });
  return ok(env, { added, year });
}

async function setWeekend({ request, env, officeId, authUser }) {
  const b = await safeJson(request);
  if (!b) return fail(env, 'بيانات غير صالحة', 400);
  const days = parseWeekend(Array.isArray(b.weekend) ? b.weekend.join(',') : b.weekend);
  const v = days.join(',');
  await env.DB.prepare(
    `INSERT INTO office_settings (office_id, weekend_days) VALUES (?, ?) ON CONFLICT (office_id) DO UPDATE SET weekend_days = excluded.weekend_days`
  ).bind(officeId, v).run();
  await audit(env, { office_id: officeId, user_id: authUser.user_id, action: 'update', entity: 'weekend', entity_id: officeId, request });
  return ok(env, { weekend: days });
}

async function update({ request, env, officeId, authUser, params }) {
  const id = toInt(params[0]);
  const b = await safeJson(request);
  if (!b) return fail(env, 'بيانات غير صالحة', 400);
  const r = readOne(b);
  if (r.error) return fail(env, r.error, 400);
  try {
    const u = await env.DB.prepare(`UPDATE office_holidays SET date = ?, label = ?, kind = ?, approx = 0 WHERE id = ? AND office_id = ?`)
      .bind(r.date, r.label, r.kind, id, officeId).run();
    if (!u.meta.changes) return fail(env, 'العطلة مش موجودة', 404);
  } catch { return fail(env, 'فيه عطلة تانية في نفس اليوم', 400); }
  await audit(env, { office_id: officeId, user_id: authUser.user_id, action: 'update', entity: 'holiday', entity_id: id, request });
  return ok(env, { saved: true });
}

async function remove({ request, env, officeId, authUser, params }) {
  const id = toInt(params[0]);
  const d = await env.DB.prepare('DELETE FROM office_holidays WHERE id = ? AND office_id = ?').bind(id, officeId).run();
  if (!d.meta.changes) return fail(env, 'العطلة مش موجودة', 404);
  await audit(env, { office_id: officeId, user_id: authUser.user_id, action: 'delete', entity: 'holiday', entity_id: id, request });
  return ok(env, { deleted: true });
}

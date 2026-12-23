// worker/routes/judgments.js
// الأحكام ومواعيد الطعن: تسجيل حكم في قضية → السيرفر بيحسب آخر ميعاد (نفس حاسبة الشاشة) → مهمة في المهام +
// تنبيهات قبلها بـ 7 و3 ويوم ويوم الميعاد (worker/services/notification-jobs.js → checkAppealDeadlines).
import { ok, fail } from '../lib/response.js';
import { audit } from '../lib/audit.js';
import { isStr, toInt, safeJson } from '../lib/validation.js';
import { canAccessCase, caseScope } from '../lib/permissions.js';
import { refsError } from '../lib/ownership.js';
import { officeToday } from '../lib/today.js';
import { officeCountry } from '../lib/country.js';
import { computeDeadline, appealType, isISODate, parseHolidays } from '../../web/js/appeal-deadlines.js';
import { officeCalendar } from './holidays.js';

export const routes = [
  { method: 'GET',    path: '/api/judgments',            handler: list },
  { method: 'POST',   path: '/api/judgments',            handler: create },
  { method: 'POST',   path: '/api/judgments/preview',    handler: preview },
  { method: 'PATCH',  path: /^\/api\/judgments\/(\d+)$/, handler: update },
  { method: 'DELETE', path: /^\/api\/judgments\/(\d+)$/, handler: remove },
];

const STATUSES = ['open', 'filed', 'waived'];
const OUTCOMES = ['for', 'against', 'partial'];
const TYPE_TITLE = { appeal: 'الاستئناف', 'appeal-urgent': 'الاستئناف', cassation: 'الطعن بالنقض', reconsideration: 'الالتماس', 'payment-order': 'التظلم', 'admin-supreme': 'الطعن', manual: 'الطعن' };

// المدخلات → مدخلات الحاسبة (أو رسالة خطأ)
function readInput(b, prev = {}, cal = null) {
  const pick = k => (b[k] !== undefined ? b[k] : prev[k]);
  const type = String(pick('appeal_type') || '');
  const t = appealType(type);
  if (!t) return { error: 'اختار نوع الطعن' };
  const judgment_date = pick('judgment_date');
  if (!isISODate(judgment_date)) return { error: 'اكتب تاريخ صدور الحكم' };
  const served = pick('served_date') || null;
  if (served && !isISODate(served)) return { error: 'تاريخ الإعلان غلط' };
  if (served && served < judgment_date) return { error: 'تاريخ الإعلان قبل تاريخ الحكم' };
  const start_basis = t.fromService || pick('start_basis') === 'service' ? 'service' : 'judgment';
  if (start_basis === 'service' && !served) return { error: 'اكتب تاريخ إعلان الحكم (الميعاد بيبدأ منه)' };
  const zone = ['border', 'abroad'].includes(pick('distance_zone')) ? pick('distance_zone') : '';
  const km = Math.max(0, Math.min(5000, Math.floor(Number(pick('distance_km')) || 0)));
  const holidays = parseHolidays(pick('holidays')).slice(0, 40);
  const calc = computeDeadline({
    type, days: pick('days'), startDate: start_basis === 'service' ? served : judgment_date, startBasis: start_basis,
    distance: { km, zone }, holidays,
    officeHolidays: cal?.holidays, weekend: cal?.weekend,
  });
  if (!calc.ok) return { error: calc.error };
  return { type, judgment_date, served, start_basis, zone, km, holidays, calc };
}

async function list({ env, officeId, url, access, authUser }) {
  const caseId = toInt(url.searchParams.get('case_id'));
  const status = url.searchParams.get('status');
  const scope = caseScope(access, authUser, 'j.case_id');
  let q = `SELECT j.*, c.case_number, c.court AS case_court, c.opponent_name, c.client_id, cl.name AS client_name
           FROM judgments j JOIN cases c ON c.id = j.case_id AND c.office_id = j.office_id
           LEFT JOIN clients cl ON cl.id = c.client_id
           WHERE j.office_id = ? AND j.deleted_at IS NULL AND c.deleted_at IS NULL${scope.sql}`;
  const binds = [officeId, ...scope.binds];
  if (caseId) { q += ' AND j.case_id = ?'; binds.push(caseId); }
  if (STATUSES.includes(status)) { q += ' AND j.status = ?'; binds.push(status); }
  q += ` ORDER BY CASE j.status WHEN 'open' THEN 0 ELSE 1 END, j.deadline ASC LIMIT 500`;
  const { results } = await env.DB.prepare(q).bind(...binds).all();
  return ok(env, { today: await officeToday(env, officeId), judgments: results || [] });
}

// حساب من غير حفظ (الشاشة بتعرض الخطوات وهي بتكتب، وده بيتأكد إن السيرفر والشاشة متفقين)
async function preview({ request, env, officeId }) {
  const b = await safeJson(request);
  if (!b) return fail(env, 'بيانات غير صالحة', 400);
  const r = readInput(b, {}, await officeCalendar(env, officeId));
  if (r.error) return fail(env, r.error, 400);
  const today = await officeToday(env, officeId);
  return ok(env, { ...r.calc, left: Math.round((new Date(r.calc.deadline) - new Date(today)) / 86400000), today });
}

async function create({ request, env, officeId, authUser, access }) {
  if ((await officeCountry(env, officeId)) !== 'EG') return fail(env, 'حاسبة مواعيد الطعن متاحة للمكاتب المصرية بس', 400);
  const b = await safeJson(request);
  if (!b) return fail(env, 'بيانات غير صالحة', 400);
  const caseId = toInt(b.case_id);
  if (!caseId) return fail(env, 'اختار القضية', 400);
  { const e = await refsError(env, officeId, { caseId }); if (e) return fail(env, e, 400); }
  if (!(await canAccessCase(env, access, authUser, caseId))) return fail(env, 'القضية مش موجودة', 400);
  const r = readInput(b, {}, await officeCalendar(env, officeId));
  if (r.error) return fail(env, r.error, 400);
  const outcome = OUTCOMES.includes(b.outcome) ? b.outcome : null;
  const summary = isStr(b.summary, 4000) ? b.summary.trim() : null;
  const court = isStr(b.court, 300) ? b.court.trim() : null;
  const notes = isStr(b.notes, 2000) ? b.notes.trim() : null;

  const ins = await env.DB.prepare(
    `INSERT INTO judgments (office_id, case_id, judgment_date, served_date, start_basis, court, summary, outcome,
       appeal_type, days, distance_km, distance_zone, holidays, deadline, notes, created_by)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
  ).bind(officeId, caseId, r.judgment_date, r.served, r.start_basis, court, summary, outcome,
    r.type, r.calc.days, r.km, r.zone || null, r.holidays.join(',') || null, r.calc.deadline, notes, authUser.user_id).run();
  const id = ins.meta.last_row_id;

  // مهمة «آخر ميعاد» عشان تظهر في المهام والأجندة (لو المستخدم مش شايلها)
  let taskId = null;
  if (b.create_task !== false) {
    const cs = await env.DB.prepare('SELECT case_number FROM cases WHERE id = ? AND office_id = ?').bind(caseId, officeId).first();
    const t = await env.DB.prepare(
      `INSERT INTO tasks (office_id, case_id, title, due_date, notes) VALUES (?,?,?,?,?)`
    ).bind(officeId, caseId, `⏳ آخر ميعاد ${TYPE_TITLE[r.type] || 'الطعن'} — قضية ${cs?.case_number || caseId}`,
      r.calc.deadline, `اتحسب من حاسبة مواعيد الطعن (حكم ${r.judgment_date}). راجع الميعاد بنفسك.`).run();
    taskId = t.meta.last_row_id;
    await env.DB.prepare('UPDATE judgments SET task_id = ? WHERE id = ?').bind(taskId, id).run();
  }

  await audit(env, { office_id: officeId, user_id: authUser.user_id, action: 'create', entity: 'judgment', entity_id: id, request });
  return ok(env, { id, deadline: r.calc.deadline, task_id: taskId, steps: r.calc.steps }, 201);
}

async function update({ request, env, officeId, authUser, access, params }) {
  const id = toInt(params[0]);
  const row = await env.DB.prepare('SELECT * FROM judgments WHERE id = ? AND office_id = ? AND deleted_at IS NULL').bind(id, officeId).first();
  if (!row) return fail(env, 'الحكم مش موجود', 404);
  if (!(await canAccessCase(env, access, authUser, row.case_id))) return fail(env, 'الحكم مش موجود', 404);
  const b = await safeJson(request);
  if (!b) return fail(env, 'بيانات غير صالحة', 400);

  // إعادة الحساب لو أي حاجة بتأثر على الميعاد اتغيرت
  const prev = { ...row, holidays: row.holidays || '' };
  const r = readInput(b, prev, await officeCalendar(env, officeId));
  if (r.error) return fail(env, r.error, 400);
  const status = b.status !== undefined ? (STATUSES.includes(b.status) ? b.status : null) : row.status;
  if (!status) return fail(env, 'الحالة غلط', 400);
  const outcome = b.outcome !== undefined ? (OUTCOMES.includes(b.outcome) ? b.outcome : null) : row.outcome;
  const txt = (k, max) => (b[k] !== undefined ? (isStr(b[k], max) ? b[k].trim() : null) : row[k]);

  await env.DB.prepare(
    `UPDATE judgments SET judgment_date=?, served_date=?, start_basis=?, court=?, summary=?, outcome=?, appeal_type=?, days=?,
       distance_km=?, distance_zone=?, holidays=?, deadline=?, status=?, notes=?, updated_at=datetime('now')
     WHERE id = ? AND office_id = ?`
  ).bind(r.judgment_date, r.served, r.start_basis, txt('court', 300), txt('summary', 4000), outcome, r.type, r.calc.days,
    r.km, r.zone || null, r.holidays.join(',') || null, r.calc.deadline, status, txt('notes', 2000), id, officeId).run();

  // المهمة المربوطة: الميعاد الجديد، ولو الطعن اتقدم أو اتصرف النظر عنه تتقفل
  if (row.task_id) {
    await env.DB.prepare(
      `UPDATE tasks SET due_date = ?, status = CASE WHEN ? = 'open' THEN status ELSE 'منجزة' END WHERE id = ? AND office_id = ?`
    ).bind(r.calc.deadline, status, row.task_id, officeId).run();
  }
  await audit(env, { office_id: officeId, user_id: authUser.user_id, action: 'update', entity: 'judgment', entity_id: id, request });
  return ok(env, { id, deadline: r.calc.deadline, status });
}

async function remove({ request, env, officeId, authUser, access, params }) {
  const id = toInt(params[0]);
  const row = await env.DB.prepare('SELECT id, case_id, task_id FROM judgments WHERE id = ? AND office_id = ? AND deleted_at IS NULL').bind(id, officeId).first();
  if (!row) return fail(env, 'الحكم مش موجود', 404);
  if (!(await canAccessCase(env, access, authUser, row.case_id))) return fail(env, 'الحكم مش موجود', 404);
  await env.DB.prepare(`UPDATE judgments SET deleted_at = datetime('now') WHERE id = ? AND office_id = ?`).bind(id, officeId).run();
  // المهمة المربوطة لو لسه مفتوحة ومحدش اشتغل عليها: تتقفل بدل ما تفضل تنبّه على ميعاد اتلغى
  if (row.task_id) {
    await env.DB.prepare(`UPDATE tasks SET status = 'منجزة' WHERE id = ? AND office_id = ? AND status != 'منجزة'`).bind(row.task_id, officeId).run();
  }
  await audit(env, { office_id: officeId, user_id: authUser.user_id, action: 'delete', entity: 'judgment', entity_id: id, request });
  return ok(env, { deleted: true });
}

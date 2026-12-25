// worker/routes/limitations.js
// حاسبة التقادم: متابعة مدة تقادم حق (مربوط بقضية أو موكل) → السيرفر بيحسب آخر يوم (نفس حاسبة الشاشة) →
// مهمة في المهام + تنبيهات قبلها بـ 30 و7 ويوم ويومها (worker/services/notification-jobs.js → checkLimitationDeadlines).
import { ok, fail } from '../lib/response.js';
import { audit } from '../lib/audit.js';
import { isStr, toInt, safeJson } from '../lib/validation.js';
import { canAccessCase, confidentialScope } from '../lib/permissions.js';
import { refsError } from '../lib/ownership.js';
import { officeToday } from '../lib/today.js';
import { officeCountry } from '../lib/country.js';
import { computeLimitation, limitationType, isISODate } from '../../web/js/limitation.js';

export const routes = [
  { method: 'GET',    path: '/api/limitations',            handler: list },
  { method: 'POST',   path: '/api/limitations',            handler: create },
  { method: 'POST',   path: '/api/limitations/preview',    handler: preview },
  { method: 'PATCH',  path: /^\/api\/limitations\/(\d+)$/, handler: update },
  { method: 'DELETE', path: /^\/api\/limitations\/(\d+)$/, handler: remove },
];

const STATUSES = ['open', 'acted', 'closed'];

const parseList = v => {
  if (Array.isArray(v)) return v;
  if (typeof v === 'string' && v) { try { const a = JSON.parse(v); return Array.isArray(a) ? a : []; } catch { return []; } }
  return [];
};
// بنخزن الحقول المعروفة بس (مفيش نص حر جوه الـ JSON)
const cleanSusp = a => a.slice(0, 20).map(p => ({ kind: String(p?.kind || ''), from: p?.from, to: p?.to }));
const cleanInt = a => a.slice(0, 20).map(e => ({ kind: String(e?.kind || ''), date: e?.date, end: e?.end || null }));

function readInput(b, prev = {}) {
  const pick = k => (b[k] !== undefined ? b[k] : prev[k]);
  const type = String(pick('lim_type') || '');
  if (!limitationType(type)) return { error: 'اختار نوع الحق' };
  const start_date = pick('start_date');
  const long_date = pick('long_date') || null;
  if (long_date && !isISODate(long_date)) return { error: 'تاريخ بداية المدة الطويلة غلط' };
  const deed = !!Number(pick('deed')) || pick('deed') === true;
  const suspensions = cleanSusp(parseList(pick('suspensions')));
  const interruptions = cleanInt(parseList(pick('interruptions')));
  const calc = computeLimitation({ type, months: pick('months'), startDate: start_date, longDate: long_date, deed, suspensions, interruptions });
  if (!calc.ok) return { error: calc.error };
  return { type, start_date, long_date, deed, suspensions, interruptions, calc };
}

// "المكلّف بيها بس": المتابعات بتاعة قضاياه، أو اللي هو عملها ومش مربوطة بقضية
function scope(access, authUser) {
  if (access?.scope !== 'assigned') return confidentialScope(access, authUser, 'l.case_id'); // وضع الشركة: القضايا السرية
  return {
    sql: ` AND ((l.case_id IS NOT NULL AND l.case_id IN (SELECT case_id FROM case_members WHERE user_id = ? AND office_id = ?))
              OR (l.case_id IS NULL AND l.created_by = ?))`,
    binds: [authUser.user_id, authUser.office_id, authUser.user_id],
  };
}

async function getRow(env, officeId, access, authUser, id) {
  const row = await env.DB.prepare('SELECT * FROM limitations WHERE id = ? AND office_id = ? AND deleted_at IS NULL').bind(id, officeId).first();
  if (!row) return null;
  if (access?.scope === 'assigned') {
    if (row.case_id ? !(await canAccessCase(env, access, authUser, row.case_id)) : row.created_by !== authUser.user_id) return null;
  } else if (row.case_id && !(await canAccessCase(env, access, authUser, row.case_id))) return null; // وضع الشركة: السرية
  return row;
}

async function list({ env, officeId, url, access, authUser }) {
  const caseId = toInt(url.searchParams.get('case_id'));
  const status = url.searchParams.get('status');
  const sc = scope(access, authUser);
  let q = `SELECT l.*, c.case_number, COALESCE(cl.name, ccl.name) AS client_name
           FROM limitations l
           LEFT JOIN cases c ON c.id = l.case_id AND c.office_id = l.office_id
           LEFT JOIN clients cl ON cl.id = l.client_id AND cl.office_id = l.office_id
           LEFT JOIN clients ccl ON ccl.id = c.client_id AND ccl.office_id = l.office_id
           WHERE l.office_id = ? AND l.deleted_at IS NULL AND (l.case_id IS NULL OR c.deleted_at IS NULL)${sc.sql}`;
  const binds = [officeId, ...sc.binds];
  if (caseId) { q += ' AND l.case_id = ?'; binds.push(caseId); }
  if (STATUSES.includes(status)) { q += ' AND l.status = ?'; binds.push(status); }
  q += ` ORDER BY CASE l.status WHEN 'open' THEN 0 ELSE 1 END, l.deadline IS NULL, l.deadline ASC LIMIT 500`;
  const { results } = await env.DB.prepare(q).bind(...binds).all();
  const rows = (results || []).map(r => ({ ...r, suspensions: parseList(r.suspensions), interruptions: parseList(r.interruptions), deed: !!r.deed }));
  return ok(env, { today: await officeToday(env, officeId), limitations: rows });
}

async function preview({ request, env, officeId }) {
  const b = await safeJson(request);
  if (!b) return fail(env, 'بيانات غير صالحة', 400);
  const r = readInput(b);
  if (r.error) return fail(env, r.error, 400);
  const today = await officeToday(env, officeId);
  return ok(env, { ...r.calc, left: r.calc.deadline ? Math.round((new Date(r.calc.deadline) - new Date(today)) / 86400000) : null, today });
}

async function create({ request, env, officeId, authUser, access }) {
  if ((await officeCountry(env, officeId)) !== 'EG') return fail(env, 'حاسبة التقادم متاحة للمكاتب المصرية بس', 400);
  const b = await safeJson(request);
  if (!b) return fail(env, 'بيانات غير صالحة', 400);
  const caseId = toInt(b.case_id) || null;
  let clientId = toInt(b.client_id) || null;
  { const e = await refsError(env, officeId, { caseId, clientId }); if (e) return fail(env, e, 400); }
  if (caseId && !(await canAccessCase(env, access, authUser, caseId))) return fail(env, 'القضية مش موجودة', 400);
  // اللي صلاحيته على قضاياه بس لازم يربط المتابعة بقضية منهم (عشان ما يشوفش موكلين مش بتوعه)
  if (access?.scope === 'assigned' && !caseId) return fail(env, 'اختار القضية', 400);
  const title = isStr(b.title, 300) ? b.title.trim() : '';
  if (!title) return fail(env, 'اكتب الحق باختصار (مثلاً: أتعاب قضية …)', 400);
  const r = readInput(b);
  if (r.error) return fail(env, r.error, 400);
  const notes = isStr(b.notes, 2000) ? b.notes.trim() : null;

  const ins = await env.DB.prepare(
    `INSERT INTO limitations (office_id, case_id, client_id, title, lim_type, months, start_date, long_date, deed,
       suspensions, interruptions, deadline, state, notes, created_by)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
  ).bind(officeId, caseId, clientId, title, r.type, r.calc.months, r.start_date, r.long_date, r.deed ? 1 : 0,
    JSON.stringify(r.suspensions), JSON.stringify(r.interruptions), r.calc.deadline, r.calc.state, notes, authUser.user_id).run();
  const id = ins.meta.last_row_id;

  let taskId = null;
  if (b.create_task !== false && r.calc.deadline) {
    const t = await env.DB.prepare(
      `INSERT INTO tasks (office_id, case_id, title, due_date, notes) VALUES (?,?,?,?,?)`
    ).bind(officeId, caseId, `⌛ آخر يوم قبل التقادم — ${title}`.slice(0, 300), r.calc.deadline,
      'اتحسب من حاسبة التقادم. اتخذ إجراء يقطع التقادم (دعوى، إنذار، حجز، إقرار) قبل الميعاد، وراجع المدة بنفسك.').run();
    taskId = t.meta.last_row_id;
    await env.DB.prepare('UPDATE limitations SET task_id = ? WHERE id = ?').bind(taskId, id).run();
  }
  await audit(env, { office_id: officeId, user_id: authUser.user_id, action: 'create', entity: 'limitation', entity_id: id, request });
  return ok(env, { id, deadline: r.calc.deadline, state: r.calc.state, task_id: taskId, steps: r.calc.steps }, 201);
}

async function update({ request, env, officeId, authUser, access, params }) {
  const id = toInt(params[0]);
  const row = await getRow(env, officeId, access, authUser, id);
  if (!row) return fail(env, 'المتابعة مش موجودة', 404);
  const b = await safeJson(request);
  if (!b) return fail(env, 'بيانات غير صالحة', 400);
  const r = readInput(b, row);
  if (r.error) return fail(env, r.error, 400);
  const status = b.status !== undefined ? (STATUSES.includes(b.status) ? b.status : null) : row.status;
  if (!status) return fail(env, 'الحالة غلط', 400);
  const title = b.title !== undefined ? (isStr(b.title, 300) ? b.title.trim() : '') : row.title;
  if (!title) return fail(env, 'اكتب الحق باختصار', 400);
  const notes = b.notes !== undefined ? (isStr(b.notes, 2000) ? b.notes.trim() : null) : row.notes;

  await env.DB.prepare(
    `UPDATE limitations SET title=?, lim_type=?, months=?, start_date=?, long_date=?, deed=?, suspensions=?, interruptions=?,
       deadline=?, state=?, status=?, notes=?, updated_at=datetime('now') WHERE id = ? AND office_id = ?`
  ).bind(title, r.type, r.calc.months, r.start_date, r.long_date, r.deed ? 1 : 0, JSON.stringify(r.suspensions),
    JSON.stringify(r.interruptions), r.calc.deadline, r.calc.state, status, notes, id, officeId).run();

  // المهمة المربوطة: الميعاد الجديد؛ ولو اتاخد إجراء، أو اتقفلت، أو التقادم واقف بدعوى شغالة → تتقفل
  // ولو رجعت مفتوحة بميعاد (الدعوى اللي كانت قاطعة التقادم خلصت) → المهمة ترجع مفتوحة بالميعاد الجديد
  const live = status === 'open' && !!r.calc.deadline;
  if (row.task_id) {
    await env.DB.prepare(
      `UPDATE tasks SET due_date = COALESCE(?, due_date), status = CASE WHEN ? THEN 'مفتوحة' ELSE 'منجزة' END WHERE id = ? AND office_id = ?`
    ).bind(r.calc.deadline, live ? 1 : 0, row.task_id, officeId).run();
  } else if (live) {
    const t = await env.DB.prepare(`INSERT INTO tasks (office_id, case_id, title, due_date, notes) VALUES (?,?,?,?,?)`)
      .bind(officeId, row.case_id, `⌛ آخر يوم قبل التقادم — ${title}`.slice(0, 300), r.calc.deadline,
        'اتحسب من حاسبة التقادم. اتخذ إجراء يقطع التقادم قبل الميعاد، وراجع المدة بنفسك.').run();
    await env.DB.prepare('UPDATE limitations SET task_id = ? WHERE id = ?').bind(t.meta.last_row_id, id).run();
  }
  await audit(env, { office_id: officeId, user_id: authUser.user_id, action: 'update', entity: 'limitation', entity_id: id, request });
  return ok(env, { id, deadline: r.calc.deadline, state: r.calc.state, status });
}

async function remove({ request, env, officeId, authUser, access, params }) {
  const id = toInt(params[0]);
  const row = await getRow(env, officeId, access, authUser, id);
  if (!row) return fail(env, 'المتابعة مش موجودة', 404);
  await env.DB.prepare(`UPDATE limitations SET deleted_at = datetime('now') WHERE id = ? AND office_id = ?`).bind(id, officeId).run();
  if (row.task_id) {
    await env.DB.prepare(`UPDATE tasks SET status = 'منجزة' WHERE id = ? AND office_id = ? AND status != 'منجزة'`).bind(row.task_id, officeId).run();
  }
  await audit(env, { office_id: officeId, user_id: authUser.user_id, action: 'delete', entity: 'limitation', entity_id: id, request });
  return ok(env, { deleted: true });
}

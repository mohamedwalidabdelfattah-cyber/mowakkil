import { ok, fail } from '../lib/response.js';
import { audit } from '../lib/audit.js';
import { safeJson, toInt, isRealDate, isTime } from '../lib/validation.js';
import { sessionWarnings } from '../lib/conflicts.js';
import { autoEntryExpense } from '../services/accounting.js';
import { createNotification } from './notifications.js';
import { canAccessCase, caseScope } from '../lib/permissions.js';
import { checkDecision, decisionNote } from '../../web/js/roll.js';
import { officeToday } from '../lib/today.js';

export const routes = [
  { method: 'POST', path: '/api/sessions',                       handler: createSession },
  { method: 'GET',  path: '/api/sessions/roll',                  handler: roll },
  { method: 'POST', path: /^\/api\/sessions\/(\d+)\/decision$/, handler: decide },
  { method: 'PATCH',  path: /^\/api\/sessions\/(\d+)$/,          handler: updateSession },
  { method: 'DELETE', path: /^\/api\/sessions\/(\d+)$/,          handler: deleteSession },
  { method: 'GET',  path: '/api/session-expenses',               handler: listExpenses },
  { method: 'POST', path: '/api/session-expenses',               handler: createExpense },
];

// الجلسة بتاعة المكتب ده؟ (ومتاحة للمستخدم لو صلاحيته "القضايا المكلّف بيها بس")
async function ownSession(env, officeId, access, authUser, id) {
  const s = await env.DB.prepare(
    `SELECT s.id, s.case_id, s.session_date, s.session_time, s.notes, s.internal_note, c.case_number
       FROM sessions s JOIN cases c ON c.id = s.case_id
      WHERE s.id = ? AND c.office_id = ? AND c.deleted_at IS NULL`
  ).bind(id, officeId).first();
  if (!s) return null;
  if (!(await canAccessCase(env, access, authUser, s.case_id))) return null;
  return s;
}

/** الملاحظة الداخلية: نص لحد 2000 حرف، والفاضي = null */
function cleanInternal(v) {
  const t = v == null ? '' : String(v).trim().slice(0, 2000);
  return t || null;
}

// الرول: جلسات يوم (الافتراضي بكرة بتوقيت المكتب) بالمحكمة والساعة والموكل والخصم والمحامين وآخر قرار
async function roll({ env, officeId, url, access, authUser }) {
  const today = await officeToday(env, officeId);
  const d = new Date(today + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + 1);
  const date = isRealDate(url.searchParams.get('date')) ? url.searchParams.get('date') : d.toISOString().slice(0, 10);
  const sc = caseScope(access, authUser, 'c.id');
  const { results } = await env.DB.prepare(
    `SELECT s.id, s.case_id, s.session_date, s.session_time, s.notes, s.internal_note, s.decision_type,
            c.case_number, c.court, c.opponent_name, c.degree, cl.name AS client_name,
            (SELECT GROUP_CONCAT(u.full_name, '، ') FROM case_members m JOIN users u ON u.id = m.user_id WHERE m.case_id = c.id) AS lawyers,
            (SELECT p.notes FROM sessions p WHERE p.case_id = s.case_id AND p.session_date < s.session_date AND p.notes IS NOT NULL AND p.notes != ''
              ORDER BY p.session_date DESC LIMIT 1) AS last_decision
       FROM sessions s
       JOIN cases c ON c.id = s.case_id AND c.office_id = ? AND c.deleted_at IS NULL
       LEFT JOIN clients cl ON cl.id = c.client_id
      WHERE s.session_date = ?${sc.sql}
      ORDER BY c.court, s.session_time IS NULL, s.session_time
      LIMIT 300`
  ).bind(officeId, date, ...sc.binds).all();
  return ok(env, { date, today, sessions: results || [] });
}

// «سجّل القرار» بعد الجلسة: القرار بيتكتب في ملاحظات الجلسة (نفس الخانة القديمة) + نوعه،
// ولو تأجيل أو حجز للحكم الجلسة الجاية بتتعمل لوحدها (لو مش موجودة في نفس اليوم)
async function decide({ request, env, authUser, officeId, access, params }) {
  const id = toInt(params[0]);
  const s = await ownSession(env, officeId, access, authUser, id);
  if (!s) return fail(env, 'الجلسة مش موجودة', 404);
  const b = await safeJson(request);
  const d = checkDecision(b, s.session_date);
  if (!d.ok) return fail(env, d.error, 400);
  const note = decisionNote(d);
  // ملاحظة داخلية مع القرار (اختيارية): لو اتبعتت بتتحفظ، ولو مش مبعوتة القديمة زي ما هي
  const internal = b.internal_note !== undefined ? cleanInternal(b.internal_note) : s.internal_note ?? null;
  await env.DB.prepare(`UPDATE sessions SET notes = ?, internal_note = ?, decision_type = ?, decided_at = datetime('now') WHERE id = ?`).bind(note, internal, d.type, id).run();
  let nextId = null, warnings = [];
  if (d.next_date) {
    const dup = await env.DB.prepare('SELECT id FROM sessions WHERE case_id = ? AND session_date = ?').bind(s.case_id, d.next_date).first();
    if (dup) nextId = dup.id;
    else {
      const r = await env.DB.prepare('INSERT INTO sessions (case_id, session_date, session_time, notes) VALUES (?,?,?,NULL)')
        .bind(s.case_id, d.next_date, d.next_time || s.session_time || null).run();
      nextId = r.meta.last_row_id;
      try { warnings = await sessionWarnings(env, officeId, { caseId: s.case_id, date: d.next_date, time: d.next_time || s.session_time, excludeId: nextId }); }
      catch (e) { console.warn('session warnings failed:', e.message); }
    }
  }
  await audit(env, {
    office_id: officeId, user_id: authUser.user_id, action: 'update', entity: 'session', entity_id: id, request,
    metadata: { decision: d.type, next_date: d.next_date, next_session_id: nextId },
  });
  return ok(env, { id, notes: note, decision_type: d.type, next_session_id: nextId, ...(warnings.length ? { warnings } : {}) });
}

// تعديل جلسة: التاريخ والوقت والملاحظات (قرار الجلسة)
async function updateSession({ request, env, authUser, officeId, access, params }) {
  const id = toInt(params[0]);
  const s = await ownSession(env, officeId, access, authUser, id);
  if (!s) return fail(env, 'الجلسة مش موجودة', 404);
  const b = await safeJson(request);
  if (!b) return fail(env, 'JSON غلط', 400);

  const date = b.session_date ?? s.session_date;
  if (!isRealDate(date)) return fail(env, 'تاريخ الجلسة غلط', 400);
  let time = s.session_time;
  if (b.session_time !== undefined) {
    if (b.session_time && !isTime(b.session_time)) return fail(env, 'وقت الجلسة غلط — اكتبه بالشكل 10:30', 400);
    time = b.session_time || null;
  }
  let notes = s.notes;
  if (b.notes !== undefined) {
    notes = b.notes == null ? null : String(b.notes).slice(0, 2000);
  }
  // الملاحظة الداخلية بتتغير بس لو اتبعتت (الشاشات القديمة اللي مبتبعتهاش مبتمسحهاش)
  const internal = b.internal_note !== undefined ? cleanInternal(b.internal_note) : s.internal_note ?? null;

  await env.DB.prepare(`UPDATE sessions SET session_date = ?, session_time = ?, notes = ?, internal_note = ? WHERE id = ?`)
    .bind(date, time, notes, internal, id).run();
  await audit(env, {
    office_id: officeId, user_id: authUser.user_id, action: 'update', entity: 'session', entity_id: id, request,
    metadata: { from: { date: s.session_date, time: s.session_time }, to: { date, time } },
  });
  let warnings = [];
  if (date !== s.session_date || time !== s.session_time) {
    try { warnings = await sessionWarnings(env, officeId, { caseId: s.case_id, date, time, excludeId: id }); }
    catch (e) { console.warn('session warnings failed:', e.message); }
  }
  return ok(env, { id, session_date: date, session_time: time, notes, internal_note: internal, ...(warnings.length ? { warnings } : {}) });
}

// حذف جلسة — لو عليها مصاريف متسجلة (ليها قيود في الحسابات) لازم تتمسح الأول
async function deleteSession({ env, authUser, officeId, access, params, request }) {
  const id = toInt(params[0]);
  const s = await ownSession(env, officeId, access, authUser, id);
  if (!s) return fail(env, 'الجلسة مش موجودة', 404);
  const exp = await env.DB.prepare(`SELECT COUNT(*) AS n FROM session_expenses WHERE session_id = ?`).bind(id).first();
  if (exp?.n) return fail(env, `الجلسة دي عليها ${exp.n} مصروف متسجل — امسح المصاريف الأول (عشان الحسابات متتلخبطش)، وبعدين امسح الجلسة`, 409);
  await env.DB.prepare(`DELETE FROM sessions WHERE id = ?`).bind(id).run();
  await audit(env, {
    office_id: officeId, user_id: authUser.user_id, action: 'delete', entity: 'session', entity_id: id, request,
    metadata: { case_id: s.case_id, date: s.session_date },
  });
  return ok(env, { deleted: true });
}

async function createSession({ request, env, authUser, officeId, access }) {
  const b = await safeJson(request);
  if (!b || !b.case_id || !b.session_date) {
    return fail(env, 'case_id و session_date مطلوبين', 400);
  }
  if (!(await canAccessCase(env, access, authUser, toInt(b.case_id)))) return fail(env, 'القضية مش موجودة', 400);

  const c = await env.DB.prepare(
    `SELECT id, case_number, court FROM cases WHERE id = ? AND office_id = ? AND deleted_at IS NULL`
  ).bind(b.case_id, officeId).first();
  if (!c) return fail(env, 'القضية مش موجودة', 400);

  if (!isRealDate(b.session_date)) return fail(env, 'تاريخ الجلسة غلط', 400);
  if (b.session_time && !isTime(b.session_time)) return fail(env, 'وقت الجلسة غلط — اكتبه بالشكل 10:30', 400);
  const time = b.session_time || null;
  const r = await env.DB.prepare(
    `INSERT INTO sessions (case_id, session_date, notes, session_time, internal_note) VALUES (?,?,?,?,?)`
  ).bind(b.case_id, b.session_date, b.notes ?? null, time, cleanInternal(b.internal_note)).run();

  await audit(env, {
    office_id: officeId, user_id: authUser.user_id,
    action: 'create', entity: 'session', entity_id: r.meta.last_row_id, request,
  });

  // 🔔 إشعار فوري
  const caseNumber = c.case_number || `#${b.case_id}`;
  await createNotification(env, {
    officeId,
    userId: null,
    type: 'session_created',
    title: '📅 جلسة جديدة',
    body: `قضية ${caseNumber}${c.court ? ' · ' + c.court : ''}\n📅 ${b.session_date}${time ? ' · ' + time : ''}`,
    link: `#case-${b.case_id}`,
    icon: '📅',
    priority: 'normal',
    referenceType: 'session',
    referenceId: r.meta.last_row_id,
    dueAt: b.session_date,
  });

  // تنبيه (مش بيمنع): نفس المحامي عنده جلسة تانية نفس اليوم والساعة
  let warnings = [];
  try { warnings = await sessionWarnings(env, officeId, { caseId: toInt(b.case_id), date: b.session_date, time, excludeId: r.meta.last_row_id }); }
  catch (e) { console.warn('session warnings failed:', e.message); }

  return ok(env, { id: r.meta.last_row_id, ...(warnings.length ? { warnings } : {}) }, 201);
}

async function listExpenses({ env, officeId }) {
  const { results } = await env.DB.prepare(
    `SELECT se.*, c.case_number FROM session_expenses se
     JOIN sessions s ON s.id = se.session_id
     JOIN cases c ON c.id = s.case_id
     WHERE c.office_id = ? ORDER BY se.created_at DESC`
  ).bind(officeId).all();
  return ok(env, results);
}

async function createExpense({ request, env, authUser, officeId }) {
  const b = await safeJson(request);
  if (!b || !b.session_id || !(Number(b.amount) > 0)) {
    return fail(env, 'بيانات ناقصة', 400);
  }

  const s = await env.DB.prepare(
    `SELECT s.id FROM sessions s
     JOIN cases c ON c.id = s.case_id
     WHERE s.id = ? AND c.office_id = ?`
  ).bind(b.session_id, officeId).first();
  if (!s) return fail(env, 'الجلسة مش موجودة', 400);

  const r = await env.DB.prepare(
    `INSERT INTO session_expenses (session_id, description, amount, billable) VALUES (?,?,?,?)`
  ).bind(b.session_id, b.description ?? null, b.amount, b.billable ? 1 : 0).run();

  try {
    await autoEntryExpense(env, {
      officeId,
      expenseId: r.meta.last_row_id,
      amount: b.amount,
      date: await officeToday(env, officeId),
      description: b.description || 'مصروف جلسة',
      accountCode: '5301',
      refType: 'session_expense',
      billable: !!b.billable,
      userId: authUser.user_id,
    });
  } catch (e) {
    console.error('auto journal entry failed:', e.message);
  }

  await audit(env, {
    office_id: officeId, user_id: authUser.user_id,
    action: 'create', entity: 'session_expense', entity_id: r.meta.last_row_id, request,
  });
  return ok(env, { id: r.meta.last_row_id }, 201);
}
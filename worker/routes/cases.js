import { ok, fail } from '../lib/response.js';
import { validBranch } from './branches.js';
import { audit } from '../lib/audit.js';
import { toInt, safeJson } from '../lib/validation.js';
import { createNotification } from './notifications.js';
import { requireLimit } from '../middleware/feature-gate.js';
import { caseScope, can } from '../lib/permissions.js';
import { officeToday } from '../lib/today.js';
import { caseWarnings } from '../lib/conflicts.js';
import { casePoaWarning } from './papers.js';
import { STAGE_IDS, STALE_DAYS, APPEAL_SOON_DAYS } from '../../web/js/case-stages.js';

export const routes = [
  { method: 'GET',    path: '/api/cases',                    handler: list },
  { method: 'POST',   path: '/api/cases',                    handler: create },
  { method: 'GET',    path: /^\/api\/cases\/(\d+)\/profile$/, handler: profile },
  { method: 'PATCH',  path: /^\/api\/cases\/(\d+)$/,          handler: updateStatus },
  { method: 'DELETE', path: /^\/api\/cases\/(\d+)$/,          handler: remove },
];

async function list({ env, officeId, url, access, authUser }) {
  const archived = url.searchParams.get('archived') === '1';
  const search   = url.searchParams.get('search');
  const type     = url.searchParams.get('type');
  const court    = url.searchParams.get('court');

  const cond = archived ? `= 'مؤرشفة'` : `!= 'مؤرشفة'`;

  // next_session: أقرب جلسة جاية (بتظهر في قايمة القضايا)
  // + بيانات لوحة المراحل والفلاتر الذكية (web/js/case-stages.js): آخر جلسة، أقرب ميعاد طعن مفتوح، طعن اترفع،
  //   الأتعاب المتبقية (لو له صلاحية يشوفها)، وهل هو في فريق القضية
  //   — بس لما الشاشة تطلبها (?extra=1 أو فلتر ذكي)، عشان القايمة العادية تفضل نفس الاستعلام والتكلفة زي الأول
  const today = await officeToday(env, officeId);
  const smart = url.searchParams.get('smart');
  const stage = url.searchParams.get('stage');
  const extra = url.searchParams.get('extra') === '1' || !!smart || !!stage;
  const seeFees = can(access, 'fees.view');
  let query = extra ? `SELECT c.*, cl.name as client_name,
                 (SELECT MIN(s.session_date) FROM sessions s WHERE s.case_id = c.id AND s.session_date >= ?) AS next_session,
                 (SELECT MAX(s.session_date) FROM sessions s WHERE s.case_id = c.id AND s.session_date < ?) AS last_session,
                 (SELECT MIN(j.deadline) FROM judgments j WHERE j.case_id = c.id AND j.status = 'open' AND j.deleted_at IS NULL) AS open_deadline,
                 (SELECT COUNT(*) FROM judgments j WHERE j.case_id = c.id AND j.status = 'filed' AND j.deleted_at IS NULL) AS appeal_filed,
                 ${seeFees ? '(SELECT COALESCE(SUM(f.amount_due - f.amount_paid), 0) FROM fees f WHERE f.case_id = c.id AND f.office_id = c.office_id)' : 'NULL'} AS fees_due,
                 EXISTS (SELECT 1 FROM case_members m WHERE m.case_id = c.id AND m.user_id = ?) AS is_mine
               FROM cases c
               LEFT JOIN clients cl ON cl.id = c.client_id
               WHERE c.office_id = ? AND c.status ${cond} AND c.deleted_at IS NULL`
    : `SELECT c.*, cl.name as client_name,
                 (SELECT MIN(s.session_date) FROM sessions s WHERE s.case_id = c.id AND s.session_date >= ?) AS next_session
               FROM cases c
               LEFT JOIN clients cl ON cl.id = c.client_id
               WHERE c.office_id = ? AND c.status ${cond} AND c.deleted_at IS NULL`;
  // «النهارده» بتوقيت المكتب
  const binds = extra ? [today, today, authUser.user_id, officeId] : [today, officeId];

  if (search) {
    // البحث بالرقم أو المحكمة أو الموكل أو الخصم أو موضوع الدعوى
    query += ' AND (c.case_number LIKE ? OR c.court LIKE ? OR cl.name LIKE ? OR c.opponent_name LIKE ? OR c.subject LIKE ?)';
    binds.push(`%${search}%`, `%${search}%`, `%${search}%`, `%${search}%`, `%${search}%`);
  }

  if (type) {
    query += ' AND c.case_type = ?';
    binds.push(type);
  }

  if (court) {
    query += ' AND c.court LIKE ?';
    binds.push(`%${court}%`);
  }

  // اللي شايف "المكلّف بيها بس"
  const scope = caseScope(access, authUser, 'c.id');
  query += scope.sql;
  binds.push(...scope.binds);

  // الفلاتر الذكية (نفس معنى matchesSmart في case-stages.js) + الترتيب بالجلسة الأقرب
  const outer = [];
  if (smart === 'stale') {
    outer.push(`next_session IS NULL AND status != 'مؤرشفة' AND COALESCE(stage, '') NOT IN ('closed', 'execution') AND (last_session IS NULL OR last_session < date(?, '-${STALE_DAYS} days'))`);
    binds.push(today);
  } else if (smart === 'fees') outer.push('fees_due > 0.004');
  else if (smart === 'appeal') { outer.push(`open_deadline BETWEEN ? AND date(?, '+${APPEAL_SOON_DAYS} days')`); binds.push(today, today); }
  else if (smart === 'mine') outer.push('is_mine > 0');
  if (STAGE_IDS.includes(stage)) { outer.push('stage = ?'); binds.push(stage); }
  const order = url.searchParams.get('sort') === 'next'
    ? ' ORDER BY next_session IS NULL, next_session ASC, id DESC'
    : ' ORDER BY created_at DESC, id DESC';
  query = `SELECT * FROM (${query}) ${outer.length ? 'WHERE ' + outer.join(' AND ') : ''}${order}`;

  // صفحات: ?limit=&offset= (من غير limit بيرجع الكل زي الأول — للأوفلاين والقوائم المنسدلة)
  const limit = Math.min(500, Math.max(0, toInt(url.searchParams.get('limit')) || 0));
  if (limit) {
    query += ' LIMIT ? OFFSET ?';
    binds.push(limit, Math.max(0, toInt(url.searchParams.get('offset')) || 0));
  }

  const { results } = await env.DB.prepare(query).bind(...binds).all();
  return ok(env, results || []);
}

async function create({ request, env, authUser, officeId }) {
  const b = await safeJson(request);
  if (!b) return fail(env, 'JSON غلط', 400);

  const casesCount = await env.DB.prepare(
    `SELECT COUNT(*) as c FROM cases WHERE office_id = ? AND deleted_at IS NULL`
  ).bind(officeId).first();

  const limitFail = await requireLimit(env, officeId, 'max_cases', casesCount?.c || 0);
  if (limitFail) return limitFail;

  if (b.client_id) {
    const c = await env.DB.prepare(
      `SELECT id FROM clients WHERE id = ? AND office_id = ? AND deleted_at IS NULL`
    ).bind(b.client_id, officeId).first();
    if (!c) return fail(env, 'الموكل مش موجود', 400);
  }

  const branchId = await validBranch(env, officeId, b.branch_id);
  if (branchId === undefined) return fail(env, 'الفرع مش موجود', 400);
  const cf = await companyCaseFields(env, officeId, b);
  if (cf.error) return fail(env, cf.error, 400);
  const r = await env.DB.prepare(
    `INSERT INTO cases (office_id, client_id, case_number, court, degree, case_type, branch_id, opponent_name, client_role, subject, claim_amount,
       confidential, outside_counsel_id, outside_budget)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
  ).bind(
    officeId,
    b.client_id ?? null,
    b.case_number ?? null,
    b.court ?? null,
    b.degree ?? null,
    b.case_type ?? null,
    branchId,
    b.opponent_name ? String(b.opponent_name).trim().slice(0, 200) : null,
    b.client_role ? String(b.client_role).trim().slice(0, 50) : null,
    b.subject ? String(b.subject).trim().slice(0, 2000) : null,
    claimAmount(b.claim_amount),
    cf.confidential || 0, cf.outside_counsel_id ?? null, cf.outside_budget ?? null
  ).run();

  await audit(env, {
    office_id: officeId, user_id: authUser.user_id,
    action: 'create', entity: 'case', entity_id: r.meta.last_row_id, request,
  });

  // اللي أنشأ القضية بيبقى في فريقها تلقائياً (+ أي أعضاء اتختاروا في الفورم)
  try {
    const members = [authUser.user_id, ...(Array.isArray(b.member_ids) ? b.member_ids.map(toInt).filter(Boolean) : [])];
    const valid = (await env.DB.prepare(
      `SELECT id FROM users WHERE office_id = ? AND id IN (${members.map(() => '?').join(',')})`
    ).bind(officeId, ...members).all()).results || [];
    await env.DB.batch(valid.map(u => env.DB.prepare(
      `INSERT OR IGNORE INTO case_members (office_id, case_id, user_id) VALUES (?,?,?)`
    ).bind(officeId, r.meta.last_row_id, u.id)));
  } catch (e) {
    console.warn('case members insert failed:', e.message);
  }

  const caseNumber = b.case_number || `#${r.meta.last_row_id}`;
  // القضية السرية: مفيش إشعار لكل الفريق
  if (!cf.confidential) await createNotification(env, {
    officeId,
    userId: null,
    type: 'case_created',
    title: '⚖️ قضية جديدة',
    body: `تم إنشاء قضية ${caseNumber}${b.court ? ' · ' + b.court : ''}`,
    link: `#case-${r.meta.last_row_id}`,
    icon: '⚖️',
    priority: 'normal',
    referenceType: 'case',
    referenceId: r.meta.last_row_id,
  });

  // تنبيهات (مش بتمنع): تعارض مصالح ورقم قضية متكرر
  let warnings = [];
  try {
    warnings = await caseWarnings(env, officeId, { id: r.meta.last_row_id, opponent_name: b.opponent_name, case_number: b.case_number, court: b.court });
    const poa = await casePoaWarning(env, officeId, toInt(b.client_id));
    if (poa) warnings.push(poa);
  } catch (e) { console.warn('case warnings failed:', e.message); }

  return ok(env, { id: r.meta.last_row_id, ...(warnings.length ? { warnings } : {}) }, 201);
}

async function profile({ env, officeId, params, access }) {
  const id = toInt(params[0]);
  if (!id) return fail(env, 'id غلط', 400);

  const caseRow = await env.DB.prepare(
    `SELECT c.*, cl.name as client_name, cl.phone as client_phone,
            cl.national_id as client_national_id,
            (SELECT o.name FROM outside_counsel o WHERE o.id = c.outside_counsel_id AND o.office_id = c.office_id) AS outside_counsel_name
     FROM cases c
     LEFT JOIN clients cl ON cl.id = c.client_id
     WHERE c.id = ? AND c.office_id = ? AND c.deleted_at IS NULL`
  ).bind(id, officeId).first();

  if (!caseRow) return fail(env, 'القضية مش موجودة', 404);

  const { results: sessions } = await env.DB.prepare(
    `SELECT * FROM sessions WHERE case_id = ? ORDER BY session_date DESC`
  ).bind(id).all();

  // كل مصاريف القضية: جلسات + مهام + مصروفات عامة متسجلة على القضية (ومين بيتحمّلها)
  const { results: expenses } = await env.DB.prepare(
    `SELECT 'session' AS source, se.id, se.description, se.amount, se.billable, s.session_date, substr(se.created_at, 1, 10) AS date
       FROM session_expenses se JOIN sessions s ON s.id = se.session_id WHERE s.case_id = ?1
     UNION ALL
     SELECT 'task', te.id, te.description, te.amount, te.billable, NULL, substr(te.created_at, 1, 10)
       FROM task_expenses te JOIN tasks t ON t.id = te.task_id WHERE t.case_id = ?1 AND te.office_id = ?2
     UNION ALL
     SELECT 'general', e.id, e.description, e.total_amount, e.is_reimbursable, NULL, e.expense_date
       FROM expenses e WHERE e.case_id = ?1 AND e.office_id = ?2
     ORDER BY date DESC`
  ).bind(id, officeId).all();

  const { results: fees } = await env.DB.prepare(
    `SELECT * FROM fees WHERE case_id = ? AND office_id = ? ORDER BY created_at DESC`
  ).bind(id, officeId).all();

  const { results: documents } = await env.DB.prepare(
    `SELECT id, doc_type, file_name, r2_key, created_at
     FROM documents
     WHERE case_id = ? AND office_id = ? AND deleted_at IS NULL
     ORDER BY created_at DESC`
  ).bind(id, officeId).all();

  const { results: tasks } = await env.DB.prepare(
    `SELECT t.*, l.name as lawyer_name
     FROM tasks t
     LEFT JOIN lawyers l ON l.id = t.lawyer_id
     WHERE t.case_id = ? AND t.office_id = ?
     ORDER BY t.created_at DESC`
  ).bind(id, officeId).all();

  // اللي مش معاه صلاحية الأتعاب/المصروفات ميشوفش الفلوس في ملف القضية
  const showFees = can(access, 'fees.view');
  const showExpenses = can(access, 'expenses.view');
  const feesOut = showFees ? (fees || []) : [];
  const expensesOut = showExpenses ? (expenses || []) : [];
  const totalFees = feesOut.reduce((s, f) => s + (f.amount_due || 0), 0);
  const totalPaid = feesOut.reduce((s, f) => s + (f.amount_paid || 0), 0);
  const totalExpenses = expensesOut.reduce((s, e) => s + (e.amount || 0), 0);

  return ok(env, {
    case: caseRow,
    sessions: sessions || [],
    expenses: expensesOut,
    fees: feesOut,
    hidden: { fees: !showFees, expenses: !showExpenses },
    documents: documents || [],
    tasks: tasks || [],
    stats: {
      total_fees: totalFees,
      total_paid: totalPaid,
      total_remaining: totalFees - totalPaid,
      total_expenses: totalExpenses,
      sessions_count: (sessions || []).length,
      tasks_count: (tasks || []).length,
      documents_count: (documents || []).length,
    },
  });
}

// وضع الشركة: قضية سرية + المحامي الخارجي وميزانيته. undefined = مبعوتش (مايتغيّرش)
const COMPANY_CASE_KEYS = ['confidential', 'outside_counsel_id', 'outside_budget', 'risk_level', 'provision'];
const RISK_LEVELS = ['low', 'medium', 'high'];
async function companyCaseFields(env, officeId, b) {
  const out = {};
  if (b.confidential !== undefined) out.confidential = b.confidential ? 1 : 0;
  if (b.outside_counsel_id !== undefined) {
    const oc = b.outside_counsel_id === null || b.outside_counsel_id === '' ? null : toInt(b.outside_counsel_id);
    if (oc) {
      const row = await env.DB.prepare('SELECT id FROM outside_counsel WHERE id = ? AND office_id = ?').bind(oc, officeId).first();
      if (!row) return { error: 'المحامي الخارجي مش موجود' };
    }
    out.outside_counsel_id = oc || null;
  }
  if (b.outside_budget !== undefined) {
    if (b.outside_budget === null || b.outside_budget === '') out.outside_budget = null;
    else {
      const n = Number(b.outside_budget);
      if (!Number.isFinite(n) || n < 0 || n > 1e12) return { error: 'الميزانية لازم تكون رقم' };
      out.outside_budget = Math.round(n * 100) / 100;
    }
  }
  if (b.risk_level !== undefined) {
    if (b.risk_level === null || b.risk_level === '') out.risk_level = null;
    else if (!RISK_LEVELS.includes(b.risk_level)) return { error: 'درجة الخطر مش معروفة' };
    else out.risk_level = b.risk_level;
  }
  if (b.provision !== undefined) {
    if (b.provision === null || b.provision === '') out.provision = null;
    else {
      const n = Number(b.provision);
      if (!Number.isFinite(n) || n < 0 || n > 1e12) return { error: 'المخصص لازم يكون رقم' };
      out.provision = Math.round(n * 100) / 100;
    }
  }
  return out;
}

async function updateStatus({ request, env, authUser, officeId, params }) {
  const id = toInt(params[0]);
  const b = await safeJson(request);
  if (b && COMPANY_CASE_KEYS.some(k => b[k] !== undefined)) {
    const f = await companyCaseFields(env, officeId, b);
    if (f.error) return fail(env, f.error, 400);
    const keys = Object.keys(f);
    const r = await env.DB.prepare(`UPDATE cases SET ${keys.map(k => `${k} = ?`).join(', ')} WHERE id = ? AND office_id = ? AND deleted_at IS NULL`)
      .bind(...keys.map(k => f[k]), id, officeId).run();
    if (!r.meta.changes) return fail(env, 'القضية مش موجودة', 404);
    // اللي خلّى القضية سرية بيفضل في فريقها (عشان ميتقفلش عليه)
    if (f.confidential === 1) {
      await env.DB.prepare('INSERT OR IGNORE INTO case_members (office_id, case_id, user_id) VALUES (?,?,?)').bind(officeId, id, authUser.user_id).run();
    }
    await audit(env, { office_id: officeId, user_id: authUser.user_id, action: 'update', entity: 'case', entity_id: id, metadata: f, request });
    const more = b.stage !== undefined || b.status || b.branch_id !== undefined
      || ['case_number', 'court', 'degree', 'case_type', 'client_id', 'opponent_name', 'client_role', 'subject', 'claim_amount'].some(k => b[k] !== undefined);
    if (!more) return ok(env, { updated: true, ...f });
  }
  // المرحلة في لوحة المراحل (null = ترجع تلقائي)
  if (b && b.stage !== undefined) {
    if (b.stage !== null && !STAGE_IDS.includes(b.stage)) return fail(env, 'مرحلة غلط', 400);
    const r = await env.DB.prepare('UPDATE cases SET stage = ? WHERE id = ? AND office_id = ? AND deleted_at IS NULL').bind(b.stage, id, officeId).run();
    if (!r.meta.changes) return fail(env, 'القضية مش موجودة', 404);
    await audit(env, { office_id: officeId, user_id: authUser.user_id, action: 'update', entity: 'case', entity_id: id, metadata: { stage: b.stage }, request });
    if (!b.status && b.branch_id === undefined && !['case_number', 'court', 'degree', 'case_type', 'client_id', 'opponent_name', 'client_role', 'subject', 'claim_amount'].some(k => b[k] !== undefined)) return ok(env, { updated: true, stage: b.stage });
  }
  const EDITABLE = ['case_number', 'court', 'degree', 'case_type', 'client_id', 'opponent_name', 'client_role', 'subject', 'claim_amount'];
  const editing = b && EDITABLE.some(k => b[k] !== undefined);
  if (!b || (!b.status && b.branch_id === undefined && !editing)) return fail(env, 'مفيش حاجة تتعدّل', 400);

  // تعديل بيانات القضية نفسها (الرقم، المحكمة، الدرجة، النوع، الموكل)
  if (editing) {
    const cur = await env.DB.prepare('SELECT * FROM cases WHERE id = ? AND office_id = ? AND deleted_at IS NULL').bind(id, officeId).first();
    if (!cur) return fail(env, 'القضية مش موجودة', 404);
    const clean = (v, max = 200) => (v == null || String(v).trim() === '' ? null : String(v).trim().slice(0, max));
    const next = {
      case_number: b.case_number !== undefined ? clean(b.case_number, 100) : cur.case_number,
      court: b.court !== undefined ? clean(b.court) : cur.court,
      degree: b.degree !== undefined ? clean(b.degree, 100) : cur.degree,
      case_type: b.case_type !== undefined ? clean(b.case_type, 100) : cur.case_type,
      client_id: b.client_id !== undefined ? (toInt(b.client_id) || null) : cur.client_id,
      opponent_name: b.opponent_name !== undefined ? clean(b.opponent_name) : cur.opponent_name,
      client_role: b.client_role !== undefined ? clean(b.client_role, 50) : cur.client_role,
      subject: b.subject !== undefined ? clean(b.subject, 2000) : cur.subject,
      claim_amount: b.claim_amount !== undefined ? claimAmount(b.claim_amount) : cur.claim_amount,
    };
    if (next.client_id && next.client_id !== cur.client_id) {
      const cl = await env.DB.prepare('SELECT id FROM clients WHERE id = ? AND office_id = ? AND deleted_at IS NULL').bind(next.client_id, officeId).first();
      if (!cl) return fail(env, 'الموكل مش موجود', 400);
    }
    await env.DB.prepare(
      'UPDATE cases SET case_number = ?, court = ?, degree = ?, case_type = ?, client_id = ?, opponent_name = ?, client_role = ?, subject = ?, claim_amount = ? WHERE id = ? AND office_id = ?'
    ).bind(next.case_number, next.court, next.degree, next.case_type, next.client_id, next.opponent_name, next.client_role, next.subject, next.claim_amount, id, officeId).run();
    await audit(env, {
      office_id: officeId, user_id: authUser.user_id, action: 'update', entity: 'case', entity_id: id, request,
      metadata: { from: Object.fromEntries(EDITABLE.map(k => [k, cur[k]])), to: next },
    });
    if (!b.status && b.branch_id === undefined) return ok(env, { updated: true, case: { id, ...next } });
  }

  // الفرع (المتقدمة)
  if (b.branch_id !== undefined) {
    const branchId = await validBranch(env, officeId, b.branch_id);
    if (branchId === undefined) return fail(env, 'الفرع مش موجود', 400);
    await env.DB.prepare('UPDATE cases SET branch_id = ? WHERE id = ? AND office_id = ?').bind(branchId, id, officeId).run();
    if (!b.status) return ok(env, { updated: true });
  }

  const r = await env.DB.prepare(
    `UPDATE cases SET status = ? WHERE id = ? AND office_id = ?`
  ).bind(b.status, id, officeId).run();

  if (r.meta.changes === 0) return fail(env, 'not found', 404);
  await audit(env, {
    office_id: officeId, user_id: authUser.user_id,
    action: 'update', entity: 'case', entity_id: id,
    metadata: { status: b.status }, request,
  });
  return ok(env, { updated: true });
}

async function remove({ request, env, authUser, officeId, params, url }) {
  const id = toInt(params[0]);
  const c = await env.DB.prepare(
    `SELECT id FROM cases WHERE id = ? AND office_id = ? AND deleted_at IS NULL`
  ).bind(id, officeId).first();
  if (!c) return fail(env, 'not found', 404);

  // القضية عليها فلوس؟ → تنبيه الأول (الشاشة بتسأل، ولو أكّد بتبعت force=1) — والأرشفة أحسن من الحذف
  if (url?.searchParams.get('force') !== '1') {
    const m = await env.DB.prepare(
      `SELECT COALESCE(SUM(amount_due - amount_paid), 0) AS due, COALESCE(SUM(amount_paid), 0) AS paid
       FROM fees WHERE case_id = ? AND office_id = ?`
    ).bind(id, officeId).first();
    const due = Math.max(0, Math.round((m?.due || 0) * 100) / 100);
    const paid = Math.round((m?.paid || 0) * 100) / 100;
    if (due > 0 || paid > 0) {
      const parts = [];
      if (due > 0) parts.push(`مستحقات لسه متدفعتش ${due}`);
      if (paid > 0) parts.push(`دفعات اتحصّلت ${paid}`);
      return fail(env, `القضية دي عليها فلوس (${parts.join('، ')}). الأفضل تأرشفها بدل ما تحذفها — الحذف بيخفيها من القوايم والفلوس بتفضل في الحسابات.`, 409,
        { code: 'CASE_HAS_MONEY', due, paid });
    }
  }

  await env.DB.batch([
    env.DB.prepare(
      `UPDATE cases SET deleted_at = datetime('now') WHERE id = ? AND office_id = ?`
    ).bind(id, officeId),
    env.DB.prepare(
      `UPDATE sessions SET notes = COALESCE(notes,'') || ' [محذوفة]' WHERE case_id = ?`
    ).bind(id),
  ]);

  await audit(env, {
    office_id: officeId, user_id: authUser.user_id,
    action: 'delete', entity: 'case', entity_id: id, request,
  });
  return ok(env, { deleted: true });
}
// قيمة الدعوى (اختيارية): رقم موجب أو null
function claimAmount(v) {
  if (v == null || v === '') return null;
  const n = Math.round(Number(String(v).replace(/[,٬\s]/g, '')) * 100) / 100;
  return Number.isFinite(n) && n > 0 ? n : null;
}

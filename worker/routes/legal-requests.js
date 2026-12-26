// worker/routes/legal-requests.js
// طلبات الإدارات للشؤون القانونية (حسابات الشركات بس).
// • «موظف من الإدارات» (role = requester): بيقدّم طلب، ويرد، ويرفع ملفات، ويتابع طلباته هو بس.
// • الفريق القانوني (صلاحيات القضايا): الفرز والتكليف والمراحل والردود (داخلية أو للطالب) ومدة الرد والتقرير.
// المكاتب (firm): 404 على كل المسارات.
import { ok, fail } from '../lib/response.js';
import { audit } from '../lib/audit.js';
import { isStr, toInt, safeJson } from '../lib/validation.js';
import { can, canAccessCase } from '../lib/permissions.js';
import { refsError } from '../lib/ownership.js';
import { officeToday } from '../lib/today.js';
import { createNotification } from './notifications.js';
import { upload as uploadDoc, download as downloadDoc } from './documents.js';
import {
  REQUEST_TYPES, PRIORITIES, REQUEST_STATUSES, OPEN_REQUEST, canMove, slaDue, daysBetween,
} from '../../web/js/legal-requests.js';

export const routes = [
  { method: 'GET',    path: '/api/legal-requests/summary',                      handler: summary },
  { method: 'GET',    path: '/api/legal-requests/report',                       handler: report },
  { method: 'GET',    path: '/api/legal-requests',                              handler: list },
  { method: 'POST',   path: '/api/legal-requests',                              handler: create },
  { method: 'GET',    path: /^\/api\/legal-requests\/(\d+)$/,                   handler: getOne },
  { method: 'PATCH',  path: /^\/api\/legal-requests\/(\d+)$/,                   handler: update },
  { method: 'DELETE', path: /^\/api\/legal-requests\/(\d+)$/,                   handler: remove },
  { method: 'POST',   path: /^\/api\/legal-requests\/(\d+)\/status$/,           handler: changeStatus },
  { method: 'POST',   path: /^\/api\/legal-requests\/(\d+)\/comments$/,         handler: comment },
  { method: 'POST',   path: /^\/api\/legal-requests\/(\d+)\/files$/,            handler: addFile },
  { method: 'GET',    path: /^\/api\/legal-requests\/(\d+)\/files\/(\d+)$/,     handler: getFile },
];

const TYPE_IDS = REQUEST_TYPES.map(t => t.id);
const PRIORITY_IDS = PRIORITIES.map(p => p.id);
const MAX_FILES = 10;
const txt = (v, n) => (v == null || String(v).trim() === '' ? null : isStr(String(v).trim(), n) ? String(v).trim() : undefined);
const isISO = v => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v + 'T00:00:00Z'));

const companyOnly = (env, access) => (access?.orgType === 'company' ? null : fail(env, 'not found', 404));
const isReq = access => access?.role === 'requester';
const deny = env => fail(env, 'مش عندك صلاحية للإجراء ده', 403, { code: 'PERMISSION_DENIED' });

/** مين يشوف أنهي طلب */
function scope(access, authUser, a = 'q') {
  const u = authUser.user_id;
  if (isReq(access)) return { sql: ` AND ${a}.requested_by = ?`, binds: [u] };
  if (access?.role === 'admin') return { sql: '', binds: [] };
  if (access?.scope === 'assigned') return { sql: ` AND (${a}.assigned_to = ? OR ${a}.created_by = ? OR ${a}.requested_by = ?)`, binds: [u, u, u] };
  return { sql: ` AND (${a}.confidential = 0 OR ${a}.assigned_to = ? OR ${a}.created_by = ? OR ${a}.requested_by = ?)`, binds: [u, u, u] };
}
const canTeamView = access => !isReq(access) && can(access, 'cases.view');
const canTeamEdit = access => !isReq(access) && can(access, 'cases.edit');

async function visibleRow(env, access, authUser, officeId, id) {
  const sc = scope(access, authUser);
  return env.DB.prepare(
    `SELECT q.*, a.full_name AS assignee_name, r.full_name AS requester_user_name, cl.name AS client_name,
            k.title AS contract_title, c.case_number
       FROM legal_requests q
       LEFT JOIN users a ON a.id = q.assigned_to AND a.office_id = q.office_id
       LEFT JOIN users r ON r.id = q.requested_by AND r.office_id = q.office_id
       LEFT JOIN clients cl ON cl.id = q.client_id AND cl.office_id = q.office_id
       LEFT JOIN contracts k ON k.id = q.contract_id AND k.office_id = q.office_id AND k.deleted_at IS NULL
       LEFT JOIN cases c ON c.id = q.case_id AND c.office_id = q.office_id AND c.deleted_at IS NULL
      WHERE q.id = ? AND q.office_id = ? AND q.deleted_at IS NULL${sc.sql}`
  ).bind(id, officeId, ...sc.binds).first();
}

const event = (env, officeId, requestId, userId, action, { from = null, to = null, note = null, internal = 0 } = {}) =>
  env.DB.prepare(
    `INSERT INTO legal_request_events (office_id, request_id, action, from_status, to_status, note, internal, user_id) VALUES (?,?,?,?,?,?,?,?)`
  ).bind(officeId, requestId, action, from, to, note, internal ? 1 : 0, userId).run();

const notify = (env, officeId, userId, type, title, body, id, priority = 'normal') =>
  createNotification(env, { officeId, userId, type, title: title.slice(0, 200), body, link: '#requests', icon: '📨', priority, referenceType: 'legal_request', referenceId: id })
    .catch(() => null);

async function teamUser(env, officeId, id) {
  if (!id) return null;
  return env.DB.prepare(`SELECT id, full_name FROM users WHERE id = ? AND office_id = ? AND COALESCE(active, 1) != 0 AND role != 'requester'`).bind(id, officeId).first();
}

// ---------------- القايمة ----------------
async function list({ env, officeId, url, access, authUser }) {
  const no = companyOnly(env, access); if (no) return no;
  if (!isReq(access) && !canTeamView(access)) return deny(env);
  const q = url.searchParams;
  const today = await officeToday(env, officeId);
  const sc = scope(access, authUser);
  let where = ` WHERE q.office_id = ? AND q.deleted_at IS NULL${sc.sql}`;
  const binds = [officeId, ...sc.binds];
  const f = q.get('filter') ?? (isReq(access) ? '' : 'open');
  if (f === 'open') where += ` AND q.status IN ('new','in_review','needs_info')`;
  else if (f === 'new') where += ` AND q.status = 'new'`;
  else if (f === 'needs_info') where += ` AND q.status = 'needs_info'`;
  else if (f === 'overdue') { where += ` AND q.status IN ('new','in_review','needs_info') AND q.due_date < ?`; binds.push(today); }
  else if (f === 'mine') { where += ` AND q.assigned_to = ? AND q.status IN ('new','in_review','needs_info')`; binds.push(authUser.user_id); }
  else if (f === 'unassigned') where += ` AND q.assigned_to IS NULL AND q.status IN ('new','in_review','needs_info')`;
  else if (f === 'closed') where += ` AND q.status IN ('done','rejected')`;
  const type = q.get('type');
  if (type && TYPE_IDS.includes(type)) { where += ' AND q.request_type = ?'; binds.push(type); }
  const dept = (q.get('department') || '').trim();
  if (dept) { where += ' AND q.department = ?'; binds.push(dept.slice(0, 80)); }
  const s = (q.get('q') || '').trim().slice(0, 100);
  if (s) { where += ` AND (q.title LIKE ? OR q.ref_no LIKE ? OR q.department LIKE ? OR q.requester_name LIKE ?)`; const l = `%${s}%`; binds.push(l, l, l, l); }
  const page = Math.max(1, toInt(q.get('page')) || 1);
  const { results } = await env.DB.prepare(
    `SELECT q.id, q.ref_no, q.title, q.request_type, q.department, q.requester_name, q.priority, q.status, q.due_date,
            q.assigned_to, q.confidential, q.created_at, q.updated_at, q.closed_at, a.full_name AS assignee_name
       FROM legal_requests q LEFT JOIN users a ON a.id = q.assigned_to AND a.office_id = q.office_id
       ${where}
      ORDER BY CASE WHEN q.status IN ('done','rejected') THEN 1 ELSE 0 END, COALESCE(q.due_date, '9999') ASC, q.id DESC
      LIMIT 51 OFFSET ?`
  ).bind(...binds, (page - 1) * 50).all();
  const items = (results || []).slice(0, 50);
  return ok(env, { items, more: (results || []).length > 50, today });
}

async function summary({ env, officeId, access, authUser }) {
  const no = companyOnly(env, access); if (no) return no;
  if (!canTeamView(access)) return deny(env);
  const today = await officeToday(env, officeId);
  const sc = scope(access, authUser);
  const r = await env.DB.prepare(
    `SELECT
       SUM(CASE WHEN q.status = 'new' THEN 1 ELSE 0 END) AS new_count,
       SUM(CASE WHEN q.status IN ('new','in_review','needs_info') THEN 1 ELSE 0 END) AS open_count,
       SUM(CASE WHEN q.status IN ('new','in_review','needs_info') AND q.due_date < ? THEN 1 ELSE 0 END) AS overdue,
       SUM(CASE WHEN q.status = 'needs_info' THEN 1 ELSE 0 END) AS needs_info,
       SUM(CASE WHEN q.status IN ('new','in_review','needs_info') AND q.assigned_to = ? THEN 1 ELSE 0 END) AS mine,
       SUM(CASE WHEN q.status IN ('new','in_review','needs_info') AND q.assigned_to IS NULL THEN 1 ELSE 0 END) AS unassigned
     FROM legal_requests q WHERE q.office_id = ? AND q.deleted_at IS NULL${sc.sql}`
  ).bind(today, authUser.user_id, officeId, ...sc.binds).first();
  const n = k => Number(r?.[k] || 0);
  return ok(env, { new: n('new_count'), open: n('open_count'), overdue: n('overdue'), needs_info: n('needs_info'), mine: n('mine'), unassigned: n('unassigned'), today });
}

// ---------------- تقرير الإدارة: الحجم والحالة ومدة الرد حسب الإدارة والنوع ----------------
async function report({ env, officeId, url, access, authUser }) {
  const no = companyOnly(env, access); if (no) return no;
  if (!canTeamView(access)) return deny(env);
  const today = await officeToday(env, officeId);
  const from = isISO(url.searchParams.get('from')) ? url.searchParams.get('from') : addDaysISO(today, -90);
  const to = isISO(url.searchParams.get('to')) ? url.searchParams.get('to') : today;
  const sc = scope(access, authUser);
  const { results } = await env.DB.prepare(
    `SELECT q.department, q.request_type, q.status, q.priority, q.due_date, date(q.created_at) AS d, date(q.closed_at) AS closed,
            date(q.first_response_at) AS responded
       FROM legal_requests q
      WHERE q.office_id = ? AND q.deleted_at IS NULL AND date(q.created_at) BETWEEN ? AND ?${sc.sql}
      LIMIT 5000`
  ).bind(officeId, from, to, ...sc.binds).all();
  const rows = results || [];
  const blank = () => ({ total: 0, open: 0, done: 0, rejected: 0, overdue: 0, on_time: 0, closed_days: 0 });
  const add = (o, r) => {
    o.total++;
    if (OPEN_REQUEST.includes(r.status)) { o.open++; if (r.due_date && r.due_date < today) o.overdue++; }
    if (r.status === 'done') o.done++;
    if (r.status === 'rejected') o.rejected++;
    if (r.closed) { o.closed_days += Math.max(0, daysBetween(r.d, r.closed)); if (!r.due_date || r.closed <= r.due_date) o.on_time++; }
  };
  const total = blank(); const byDept = {}; const byType = {};
  let responded = 0, respDays = 0;
  for (const r of rows) {
    add(total, r);
    add(byDept[r.department || '—'] ||= blank(), r);
    add(byType[r.request_type] ||= blank(), r);
    if (r.responded) { responded++; respDays += Math.max(0, daysBetween(r.d, r.responded)); }
  }
  const fin = o => {
    const closed = o.done + o.rejected;
    return { ...o, avg_close_days: closed ? Math.round((o.closed_days / closed) * 10) / 10 : null, on_time_pct: closed ? Math.round((o.on_time / closed) * 100) : null };
  };
  return ok(env, {
    from, to, today,
    total: { ...fin(total), avg_first_response_days: responded ? Math.round((respDays / responded) * 10) / 10 : null },
    by_department: Object.entries(byDept).map(([department, o]) => ({ department, ...fin(o) })).sort((a, b) => b.total - a.total),
    by_type: Object.entries(byType).map(([type, o]) => ({ type, ...fin(o) })).sort((a, b) => b.total - a.total),
  });
}
function addDaysISO(iso, n) {
  const d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

// ---------------- إضافة ----------------
async function create({ request, env, officeId, access, authUser }) {
  const no = companyOnly(env, access); if (no) return no;
  const requester = isReq(access);
  if (!requester && !can(access, 'cases.create')) return deny(env);
  const b = await safeJson(request);
  if (!b) return fail(env, 'JSON غلط', 400);
  const title = txt(b.title, 300);
  if (!title) return fail(env, 'اكتب عنوان الطلب', 400);
  const description = txt(b.description, 6000);
  if (description === undefined) return fail(env, 'التفاصيل طويلة قوي', 400);
  const type = b.request_type || 'other';
  if (!TYPE_IDS.includes(type)) return fail(env, 'نوع الطلب مش معروف', 400);
  const priority = b.priority || 'normal';
  if (!PRIORITY_IDS.includes(priority)) return fail(env, 'الأولوية مش معروفة', 400);
  if (b.due_date && !isISO(b.due_date)) return fail(env, 'الميعاد المطلوب مش تاريخ صحيح', 400);
  const today = await officeToday(env, officeId);
  const due = slaDue(priority, today, b.due_date || null);
  let department = txt(b.department, 80);
  if (department === undefined) return fail(env, 'اسم الإدارة طويل', 400);

  const me = await env.DB.prepare('SELECT full_name, department FROM users WHERE id = ? AND office_id = ?').bind(authUser.user_id, officeId).first();
  let requesterName = null, requestedBy = null, assignedTo = null, clientId = null, contractId = null, caseId = null, confidential = 0;
  if (requester) {
    requestedBy = authUser.user_id;
    requesterName = me?.full_name || null;
    department = department || me?.department || null;
  } else {
    requesterName = txt(b.requester_name, 120) ?? null;
    if (requesterName === undefined) return fail(env, 'اسم مقدّم الطلب طويل', 400);
    confidential = b.confidential ? 1 : 0;
    if (b.assigned_to) {
      const u = await teamUser(env, officeId, toInt(b.assigned_to));
      if (!u) return fail(env, 'المسؤول مش من الفريق القانوني', 400);
      assignedTo = u.id;
    }
    const refs = await readRefs(env, officeId, access, authUser, b);
    if (refs.error) return fail(env, refs.error, 400);
    ({ clientId, contractId, caseId } = refs);
  }

  const cnt = await env.DB.prepare('SELECT COUNT(*) AS n FROM legal_requests WHERE office_id = ?').bind(officeId).first();
  const ref = `${today.slice(0, 4)}-${String(Number(cnt?.n || 0) + 1).padStart(4, '0')}`;
  const r = await env.DB.prepare(
    `INSERT INTO legal_requests (office_id, ref_no, title, request_type, department, requester_name, client_id, priority, status,
       description, due_date, assigned_to, contract_id, case_id, confidential, requested_by, created_by)
     VALUES (?,?,?,?,?,?,?,?,'new',?,?,?,?,?,?,?,?)`
  ).bind(officeId, ref, title, type, department, requesterName, clientId, priority, description, due, assignedTo,
    contractId, caseId, confidential, requestedBy, authUser.user_id).run();
  const id = r.meta.last_row_id;
  await event(env, officeId, id, authUser.user_id, 'create', { to: 'new' });
  await audit(env, { office_id: officeId, user_id: authUser.user_id, action: 'create', entity: 'legal_request', entity_id: id, request });
  const label = `${department ? department + ': ' : ''}${title}`;
  if (assignedTo && assignedTo !== authUser.user_id) {
    await notify(env, officeId, assignedTo, 'legal_request_assigned', `📨 اتكلّفت بطلب — ${label}`, `رقم ${ref} · الرد قبل ${due}`, id, priority === 'urgent' ? 'urgent' : 'high');
  } else if (!assignedTo && !confidential) {
    await notify(env, officeId, null, 'legal_request_new', `📨 طلب قانوني جديد — ${label}`, `رقم ${ref} · الرد قبل ${due}`, id, priority === 'urgent' ? 'urgent' : 'high');
  }
  return ok(env, { id, ref_no: ref, due_date: due, status: 'new' }, 201);
}

async function readRefs(env, officeId, access, authUser, b, cur = {}) {
  const out = { clientId: cur.client_id ?? null, contractId: cur.contract_id ?? null, caseId: cur.case_id ?? null };
  const id = v => (v === null || v === '' ? null : toInt(v));
  if (b.client_id !== undefined) {
    out.clientId = id(b.client_id);
    if (out.clientId && await refsError(env, officeId, { clientId: out.clientId })) return { error: 'الجهة مش موجودة' };
  }
  if (b.case_id !== undefined) {
    out.caseId = id(b.case_id);
    if (out.caseId && (await refsError(env, officeId, { caseId: out.caseId }) || !(await canAccessCase(env, access, authUser, out.caseId)))) return { error: 'القضية مش موجودة' };
  }
  if (b.contract_id !== undefined) {
    out.contractId = id(b.contract_id);
    if (out.contractId) {
      const k = await env.DB.prepare('SELECT id FROM contracts WHERE id = ? AND office_id = ? AND deleted_at IS NULL').bind(out.contractId, officeId).first();
      if (!k) return { error: 'العقد مش موجود' };
    }
  }
  return out;
}

// ---------------- ملف الطلب ----------------
async function getOne({ env, officeId, params, access, authUser }) {
  const no = companyOnly(env, access); if (no) return no;
  if (!isReq(access) && !canTeamView(access)) return deny(env);
  const id = toInt(params[0]);
  const q = await visibleRow(env, access, authUser, officeId, id);
  if (!q) return fail(env, 'الطلب مش موجود', 404);
  const requester = isReq(access);
  const { results: events } = await env.DB.prepare(
    `SELECT e.id, e.action, e.from_status, e.to_status, e.note, e.internal, e.created_at, e.user_id, u.full_name AS by_name, u.role AS by_role
       FROM legal_request_events e LEFT JOIN users u ON u.id = e.user_id AND u.office_id = e.office_id
      WHERE e.request_id = ? AND e.office_id = ?${requester ? ' AND e.internal = 0' : ''} ORDER BY e.id`
  ).bind(id, officeId).all();
  const { results: files } = await env.DB.prepare(
    `SELECT d.id, d.file_name, d.file_size, f.created_at, u.full_name AS by_name
       FROM legal_request_files f JOIN documents d ON d.id = f.document_id AND d.office_id = f.office_id AND d.deleted_at IS NULL
       LEFT JOIN users u ON u.id = f.created_by AND u.office_id = f.office_id
      WHERE f.request_id = ? AND f.office_id = ? ORDER BY f.id`
  ).bind(id, officeId).all();
  const out = { ...q };
  if (requester) {
    // الطالب: من غير ربط الجهة/العقد/القضية ولا اسم المسؤول الداخلي لو الطلب سري
    delete out.client_id; delete out.contract_id; delete out.case_id; delete out.client_name; delete out.contract_title; delete out.case_number;
    delete out.confidential; delete out.created_by;
  }
  return ok(env, {
    request: out,
    events: (events || []).map(e => (requester ? { ...e, by_name: e.by_role === 'requester' ? e.by_name : (e.by_name ? 'الإدارة القانونية' : null), user_id: undefined, by_role: undefined } : e)),
    files: files || [],
    can_edit: canTeamEdit(access),
    can_delete: !requester && can(access, 'cases.delete'),
    today: await officeToday(env, officeId),
  });
}

// ---------------- تعديل (الفريق) ----------------
async function update({ request, env, officeId, params, access, authUser }) {
  const no = companyOnly(env, access); if (no) return no;
  if (!canTeamEdit(access)) return deny(env);
  const id = toInt(params[0]);
  const q = await visibleRow(env, access, authUser, officeId, id);
  if (!q) return fail(env, 'الطلب مش موجود', 404);
  const b = await safeJson(request);
  if (!b) return fail(env, 'JSON غلط', 400);
  const set = {};
  if (b.title !== undefined) { const v = txt(b.title, 300); if (!v) return fail(env, 'اكتب عنوان الطلب', 400); set.title = v; }
  if (b.description !== undefined) { const v = txt(b.description, 6000); if (v === undefined) return fail(env, 'التفاصيل طويلة قوي', 400); set.description = v; }
  if (b.request_type !== undefined) { if (!TYPE_IDS.includes(b.request_type)) return fail(env, 'نوع الطلب مش معروف', 400); set.request_type = b.request_type; }
  if (b.priority !== undefined) { if (!PRIORITY_IDS.includes(b.priority)) return fail(env, 'الأولوية مش معروفة', 400); set.priority = b.priority; }
  if (b.due_date !== undefined) { if (b.due_date !== null && !isISO(b.due_date)) return fail(env, 'ميعاد الرد مش تاريخ صحيح', 400); set.due_date = b.due_date || null; }
  if (b.department !== undefined) { const v = txt(b.department, 80); if (v === undefined) return fail(env, 'اسم الإدارة طويل', 400); set.department = v; }
  if (b.requester_name !== undefined && !q.requested_by) { const v = txt(b.requester_name, 120); if (v === undefined) return fail(env, 'الاسم طويل', 400); set.requester_name = v; }
  if (b.confidential !== undefined) set.confidential = b.confidential ? 1 : 0;
  let newAssignee = null;
  if (b.assigned_to !== undefined) {
    const uid = b.assigned_to ? toInt(b.assigned_to) : null;
    if (uid) { const u = await teamUser(env, officeId, uid); if (!u) return fail(env, 'المسؤول مش من الفريق القانوني', 400); newAssignee = u; }
    set.assigned_to = uid;
  }
  const refs = await readRefs(env, officeId, access, authUser, b, q);
  if (refs.error) return fail(env, refs.error, 400);
  if (b.client_id !== undefined) set.client_id = refs.clientId;
  if (b.contract_id !== undefined) set.contract_id = refs.contractId;
  if (b.case_id !== undefined) set.case_id = refs.caseId;
  // سري من غير مالك الحساب: اللي عمله لازم يفضل شايفه (بيبقى هو المسؤول لو مفيش مسؤول)
  if (set.confidential === 1 && access.role !== 'admin' && !(set.assigned_to ?? q.assigned_to) && q.created_by !== authUser.user_id && q.requested_by !== authUser.user_id) {
    set.assigned_to = authUser.user_id;
  }
  const keys = Object.keys(set);
  if (!keys.length) return fail(env, 'مفيش تغييرات', 400);
  await env.DB.prepare(
    `UPDATE legal_requests SET ${keys.map(k => `${k} = ?`).join(', ')}, updated_at = datetime('now') WHERE id = ? AND office_id = ?`
  ).bind(...keys.map(k => set[k]), id, officeId).run();
  if (set.assigned_to !== undefined && set.assigned_to !== q.assigned_to) {
    await event(env, officeId, id, authUser.user_id, 'assign', { note: newAssignee ? `المسؤول: ${newAssignee.full_name}` : 'من غير مسؤول', internal: 1 });
    if (newAssignee && newAssignee.id !== authUser.user_id) {
      await notify(env, officeId, newAssignee.id, 'legal_request_assigned', `📨 اتكلّفت بطلب — ${set.title || q.title}`, `رقم ${q.ref_no} · الرد قبل ${set.due_date ?? q.due_date ?? '—'}`, id, 'high');
    }
  }
  const other = keys.filter(k => k !== 'assigned_to');
  if (other.length) await event(env, officeId, id, authUser.user_id, 'update', { note: other.join(', '), internal: 1 });
  await audit(env, { office_id: officeId, user_id: authUser.user_id, action: 'update', entity: 'legal_request', entity_id: id, request, metadata: { fields: keys } });
  return ok(env, { id, updated: true });
}

// ---------------- المراحل (الفريق) ----------------
async function changeStatus({ request, env, officeId, params, access, authUser }) {
  const no = companyOnly(env, access); if (no) return no;
  if (!canTeamEdit(access)) return deny(env);
  const id = toInt(params[0]);
  const q = await visibleRow(env, access, authUser, officeId, id);
  if (!q) return fail(env, 'الطلب مش موجود', 404);
  const b = (await safeJson(request)) || {};
  if (!REQUEST_STATUSES[b.to] || !canMove(q.status, b.to)) return fail(env, 'النقلة دي مش مسموحة من الحالة الحالية', 400);
  const note = txt(b.note, 4000);
  if (note === undefined) return fail(env, 'الرد طويل قوي', 400);
  if (b.to === 'needs_info' && !note) return fail(env, 'اكتب المعلومات المطلوبة من الطالب', 400);
  const closing = b.to === 'done' || b.to === 'rejected';
  const r = await env.DB.prepare(
    `UPDATE legal_requests SET status = ?, updated_at = datetime('now'),
        first_response_at = COALESCE(first_response_at, datetime('now')),
        closed_at = ${closing ? "datetime('now')" : 'NULL'}${closing && note ? ', resolution = ?' : ''}
      WHERE id = ? AND office_id = ? AND status = ?`
  ).bind(b.to, ...(closing && note ? [note] : []), id, officeId, q.status).run();
  if (!r.meta.changes) return fail(env, 'الحالة اتغيّرت من حد تاني — حدّث الصفحة', 409);
  await event(env, officeId, id, authUser.user_id, 'status', { from: q.status, to: b.to, note });
  await audit(env, { office_id: officeId, user_id: authUser.user_id, action: 'update', entity: 'legal_request', entity_id: id, request, metadata: { status: { from: q.status, to: b.to } } });
  if (q.requested_by && q.requested_by !== authUser.user_id) {
    const s = REQUEST_STATUSES[b.to];
    await notify(env, officeId, q.requested_by, 'legal_request_update', `${s.icon} طلبك «${q.title}»: ${s.reqLabel || s.label}`, note ? note.slice(0, 300) : `رقم ${q.ref_no}`, id, b.to === 'needs_info' ? 'high' : 'normal');
  }
  return ok(env, { id, status: b.to });
}

// ---------------- الردود ----------------
async function comment({ request, env, officeId, params, access, authUser }) {
  const no = companyOnly(env, access); if (no) return no;
  const requester = isReq(access);
  if (!requester && !canTeamEdit(access)) return deny(env);
  const id = toInt(params[0]);
  const q = await visibleRow(env, access, authUser, officeId, id);
  if (!q) return fail(env, 'الطلب مش موجود', 404);
  const b = (await safeJson(request)) || {};
  const note = txt(b.note, 4000);
  if (!note) return fail(env, 'اكتب الرد', 400);
  const internal = requester ? 0 : (b.internal === false || b.internal === 0 ? 0 : 1);
  await event(env, officeId, id, authUser.user_id, 'comment', { note, internal });
  let status = q.status;
  if (requester) {
    // رد الطالب على «محتاج معلومات» بيرجّع الطلب للدراسة
    if (q.status === 'needs_info') {
      const r = await env.DB.prepare(`UPDATE legal_requests SET status = 'in_review', updated_at = datetime('now') WHERE id = ? AND office_id = ? AND status = 'needs_info'`).bind(id, officeId).run();
      if (r.meta.changes) { status = 'in_review'; await event(env, officeId, id, authUser.user_id, 'status', { from: 'needs_info', to: 'in_review', note: 'الطالب رد' }); }
    } else {
      await env.DB.prepare(`UPDATE legal_requests SET updated_at = datetime('now') WHERE id = ? AND office_id = ?`).bind(id, officeId).run();
    }
    const label = `💬 رد من ${q.department || q.requester_name || 'الطالب'} — ${q.title}`;
    if (q.assigned_to) await notify(env, officeId, q.assigned_to, 'legal_request_update', label, note.slice(0, 300), id, 'high');
    else if (!q.confidential) await notify(env, officeId, null, 'legal_request_new', label, note.slice(0, 300), id, 'high');
  } else {
    await env.DB.prepare(
      `UPDATE legal_requests SET updated_at = datetime('now')${internal ? '' : ", first_response_at = COALESCE(first_response_at, datetime('now'))"} WHERE id = ? AND office_id = ?`
    ).bind(id, officeId).run();
    if (!internal && q.requested_by && q.requested_by !== authUser.user_id) {
      await notify(env, officeId, q.requested_by, 'legal_request_update', `💬 رد الإدارة القانونية على «${q.title}»`, note.slice(0, 300), id);
    }
  }
  return ok(env, { id, status, internal: !!internal }, 201);
}

// ---------------- الملفات ----------------
async function addFile({ request, env, officeId, params, access, authUser }) {
  const no = companyOnly(env, access); if (no) return no;
  const requester = isReq(access);
  if (!requester && !canTeamEdit(access)) return deny(env);
  const id = toInt(params[0]);
  const q = await visibleRow(env, access, authUser, officeId, id);
  if (!q) return fail(env, 'الطلب مش موجود', 404);
  if (requester && !OPEN_REQUEST.includes(q.status)) return fail(env, 'الطلب اتقفل — مينفعش تضيف ملفات', 400);
  const n = await env.DB.prepare('SELECT COUNT(*) AS n FROM legal_request_files WHERE request_id = ? AND office_id = ?').bind(id, officeId).first();
  if (Number(n?.n || 0) >= MAX_FILES) return fail(env, `أقصى حاجة ${MAX_FILES} ملفات في الطلب`, 400);
  const src = new URL(request.url);
  const u = new URL('/api/documents', src.origin);
  u.searchParams.set('file_name', (src.searchParams.get('file_name') || 'ملف').slice(0, 200));
  u.searchParams.set('notes', `مرفق طلب قانوني ${q.ref_no || '#' + id}`);
  const res = await uploadDoc({
    request: new Request(u.toString(), { method: 'POST', headers: { 'content-type': request.headers.get('content-type') || 'application/octet-stream' }, body: request.body }),
    env, authUser, officeId,
  });
  if (res.status >= 400) return res;
  const doc = await res.clone().json().catch(() => null);
  const docId = toInt(doc?.id ?? doc?.data?.id);
  if (!docId) return fail(env, 'فشل حفظ الملف', 500);
  await env.DB.prepare('INSERT INTO legal_request_files (office_id, request_id, document_id, created_by) VALUES (?,?,?,?)').bind(officeId, id, docId, authUser.user_id).run();
  await event(env, officeId, id, authUser.user_id, 'file', { note: (src.searchParams.get('file_name') || '').slice(0, 200), internal: 0 });
  await env.DB.prepare(`UPDATE legal_requests SET updated_at = datetime('now') WHERE id = ? AND office_id = ?`).bind(id, officeId).run();
  return ok(env, { id: docId }, 201);
}

async function getFile({ env, officeId, params, access, authUser }) {
  const no = companyOnly(env, access); if (no) return no;
  if (!isReq(access) && !canTeamView(access)) return deny(env);
  const id = toInt(params[0]), docId = toInt(params[1]);
  const q = await visibleRow(env, access, authUser, officeId, id);
  if (!q) return fail(env, 'الطلب مش موجود', 404);
  const link = await env.DB.prepare('SELECT id FROM legal_request_files WHERE request_id = ? AND document_id = ? AND office_id = ?').bind(id, docId, officeId).first();
  if (!link) return fail(env, 'not found', 404);
  return downloadDoc({ env, officeId, params: [String(docId)], access, authUser });
}

// ---------------- حذف (ناعم) ----------------
async function remove({ request, env, officeId, params, access, authUser }) {
  const no = companyOnly(env, access); if (no) return no;
  if (isReq(access) || !can(access, 'cases.delete')) return deny(env);
  const id = toInt(params[0]);
  const q = await visibleRow(env, access, authUser, officeId, id);
  if (!q) return fail(env, 'الطلب مش موجود', 404);
  await env.DB.prepare(`UPDATE legal_requests SET deleted_at = datetime('now') WHERE id = ? AND office_id = ?`).bind(id, officeId).run();
  await audit(env, { office_id: officeId, user_id: authUser.user_id, action: 'delete', entity: 'legal_request', entity_id: id, request });
  return ok(env, { deleted: true });
}

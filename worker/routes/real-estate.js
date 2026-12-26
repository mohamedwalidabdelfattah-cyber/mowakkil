// worker/routes/real-estate.js
// حزمة العقارات (حسابات الشركات بس): المشروعات ← الوحدات والمشترين ← الأقساط والشيكات،
// وتحويل الشيكات المرتدة لقضايا دفعة واحدة، وتقرير لكل مشروع. المكاتب: 404.
// الصلاحيات: صلاحيات القضايا (عرض/إضافة/تعديل/حذف). اللي شايف «المكلّف بيه بس» مالوش دخل على المحفظة العقارية.
import { ok, fail } from '../lib/response.js';
import { audit } from '../lib/audit.js';
import { isStr, toInt, safeJson } from '../lib/validation.js';
import { can } from '../lib/permissions.js';
import { officeToday } from '../lib/today.js';
import { officeCountry } from '../lib/country.js';
import { requireLimit } from '../middleware/feature-gate.js';
import { createNotification } from './notifications.js';
import {
  UNIT_TYPES, UNIT_STATUSES, PAY_KINDS, PAY_STATUSES, MAX_SCHEDULE, isISO,
} from '../../web/js/real-estate.js';

export const routes = [
  { method: 'GET',    path: '/api/re/summary',                                handler: summary },
  { method: 'GET',    path: '/api/re/report',                                 handler: report },
  { method: 'GET',    path: '/api/re/projects',                               handler: listProjects },
  { method: 'POST',   path: '/api/re/projects',                               handler: createProject },
  { method: 'GET',    path: /^\/api\/re\/projects\/(\d+)$/,                   handler: getProject },
  { method: 'PATCH',  path: /^\/api\/re\/projects\/(\d+)$/,                   handler: updateProject },
  { method: 'DELETE', path: /^\/api\/re\/projects\/(\d+)$/,                   handler: deleteProject },
  { method: 'GET',    path: '/api/re/units',                                  handler: listUnits },
  { method: 'POST',   path: '/api/re/units',                                  handler: createUnit },
  { method: 'POST',   path: '/api/re/units/import',                           handler: importUnits },
  { method: 'DELETE', path: /^\/api\/re\/units\/import\/(reimp_[\w-]{6,40})$/, handler: undoImport },
  { method: 'GET',    path: /^\/api\/re\/units\/(\d+)$/,                      handler: getUnit },
  { method: 'PATCH',  path: /^\/api\/re\/units\/(\d+)$/,                      handler: updateUnit },
  { method: 'DELETE', path: /^\/api\/re\/units\/(\d+)$/,                      handler: deleteUnit },
  { method: 'POST',   path: /^\/api\/re\/units\/(\d+)\/payments$/,            handler: addPayments },
  { method: 'GET',    path: '/api/re/payments',                               handler: listPayments },
  { method: 'POST',   path: '/api/re/payments/status',                        handler: bulkStatus },
  { method: 'PATCH',  path: /^\/api\/re\/payments\/(\d+)$/,                   handler: updatePayment },
  { method: 'DELETE', path: /^\/api\/re\/payments\/(\d+)$/,                   handler: deletePayment },
  { method: 'POST',   path: '/api/re/cases',                                  handler: casesFromBounced },
];

const TYPE_IDS = UNIT_TYPES.map(t => t.id);
const KIND_IDS = PAY_KINDS.map(k => k.id);
const MAX_IMPORT = 2000, CHUNK = 200, MAX_CASES = 50;
const txt = (v, n) => (v == null || String(v).trim() === '' ? null : isStr(String(v).trim(), n) ? String(v).trim() : undefined);
const num = v => (v === null || v === '' || v === undefined ? null : Number.isFinite(Number(v)) && Number(v) >= 0 ? Math.round(Number(v) * 100) / 100 : undefined);
const date = v => (v === null || v === '' || v === undefined ? null : isISO(v) ? v : undefined);
const deny = env => fail(env, 'مش عندك صلاحية للإجراء ده', 403, { code: 'PERMISSION_DENIED' });

/** بوابة: شركة + صلاحية + مش «المكلّف بيه بس» */
function gate(env, access, perm = 'cases.view') {
  if (access?.orgType !== 'company') return fail(env, 'not found', 404);
  if (access.role === 'requester' || !can(access, perm)) return deny(env);
  if (access.role !== 'admin' && access.scope === 'assigned') return fail(env, 'المشروعات والوحدات لمدير الإدارة واللي شايفين كل القضايا بس', 403, { code: 'PERMISSION_DENIED' });
  return null;
}

const getProj = (env, officeId, id) =>
  env.DB.prepare('SELECT * FROM re_projects WHERE id = ? AND office_id = ? AND deleted_at IS NULL').bind(id, officeId).first();
const getUnitRow = (env, officeId, id) =>
  env.DB.prepare('SELECT * FROM re_units WHERE id = ? AND office_id = ? AND deleted_at IS NULL').bind(id, officeId).first();
async function clientOk(env, officeId, id) {
  if (!id) return true;
  return !!(await env.DB.prepare('SELECT id FROM clients WHERE id = ? AND office_id = ? AND deleted_at IS NULL').bind(id, officeId).first());
}

// ======================= الملخص (كارت الرئيسية + فوق الشاشة) =======================
async function summary({ env, officeId, access }) {
  const no = gate(env, access); if (no) return no;
  const today = await officeToday(env, officeId);
  const in7 = addDays(today, 7);
  const r = await env.DB.prepare(
    `SELECT
       SUM(CASE WHEN status = 'pending' AND due_date = ? THEN 1 ELSE 0 END) AS due_today,
       SUM(CASE WHEN status = 'pending' AND due_date = ? THEN amount ELSE 0 END) AS due_today_amount,
       SUM(CASE WHEN status = 'pending' AND due_date > ? AND due_date <= ? THEN 1 ELSE 0 END) AS due_week,
       SUM(CASE WHEN status = 'pending' AND due_date < ? THEN 1 ELSE 0 END) AS overdue,
       SUM(CASE WHEN status = 'pending' AND due_date < ? THEN amount ELSE 0 END) AS overdue_amount,
       SUM(CASE WHEN status = 'bounced' AND case_id IS NULL THEN 1 ELSE 0 END) AS bounced_open,
       SUM(CASE WHEN status = 'bounced' AND case_id IS NULL THEN amount ELSE 0 END) AS bounced_open_amount
     FROM re_payments WHERE office_id = ? AND deleted_at IS NULL`
  ).bind(today, today, today, in7, today, today, officeId).first();
  const p = await env.DB.prepare(
    `SELECT (SELECT COUNT(*) FROM re_projects WHERE office_id = ? AND deleted_at IS NULL) AS projects,
            (SELECT COUNT(*) FROM re_units WHERE office_id = ? AND deleted_at IS NULL) AS units`
  ).bind(officeId, officeId).first();
  const n = k => Number(r?.[k] || 0);
  return ok(env, {
    today, projects: Number(p?.projects || 0), units: Number(p?.units || 0),
    due_today: n('due_today'), due_today_amount: n('due_today_amount'), due_week: n('due_week'),
    overdue: n('overdue'), overdue_amount: n('overdue_amount'), bounced_open: n('bounced_open'), bounced_open_amount: n('bounced_open_amount'),
  });
}
function addDays(iso, k) { const d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + k); return d.toISOString().slice(0, 10); }

// ======================= المشروعات =======================
async function listProjects({ env, officeId, access }) {
  const no = gate(env, access); if (no) return no;
  const today = await officeToday(env, officeId);
  const { results } = await env.DB.prepare(
    `SELECT p.id, p.name, p.location, p.status, p.client_id, p.license_no, cl.name AS client_name,
            (SELECT COUNT(*) FROM re_units u WHERE u.project_id = p.id AND u.office_id = p.office_id AND u.deleted_at IS NULL) AS units,
            (SELECT COUNT(*) FROM re_units u WHERE u.project_id = p.id AND u.office_id = p.office_id AND u.deleted_at IS NULL AND u.status IN ('sold','delivered')) AS sold,
            (SELECT COUNT(*) FROM re_payments x WHERE x.project_id = p.id AND x.office_id = p.office_id AND x.deleted_at IS NULL AND x.status = 'pending' AND x.due_date < ?) AS overdue,
            (SELECT COUNT(*) FROM re_payments x WHERE x.project_id = p.id AND x.office_id = p.office_id AND x.deleted_at IS NULL AND x.status = 'bounced' AND x.case_id IS NULL) AS bounced_open
       FROM re_projects p LEFT JOIN clients cl ON cl.id = p.client_id AND cl.office_id = p.office_id
      WHERE p.office_id = ? AND p.deleted_at IS NULL ORDER BY p.status = 'closed', p.name LIMIT 300`
  ).bind(today, officeId).all();
  return ok(env, { items: results || [], today });
}

function readProject(b, partial) {
  const out = {};
  if (!partial || b.name !== undefined) { const v = txt(b.name, 160); if (!v) return { error: 'اكتب اسم المشروع' }; out.name = v; }
  for (const [k, n] of [['location', 200], ['license_no', 80], ['notes', 3000]]) {
    if (b[k] !== undefined) { const v = txt(b[k], n); if (v === undefined) return { error: 'نص طويل قوي' }; out[k] = v; }
  }
  if (b.status !== undefined) { if (!['active', 'closed'].includes(b.status)) return { error: 'حالة المشروع مش مظبوطة' }; out.status = b.status; }
  if (b.client_id !== undefined) out.client_id = b.client_id ? toInt(b.client_id) : null;
  return { out };
}

async function createProject({ request, env, officeId, access, authUser }) {
  const no = gate(env, access, 'cases.create'); if (no) return no;
  const b = await safeJson(request); if (!b) return fail(env, 'JSON غلط', 400);
  const { out, error } = readProject(b, false); if (error) return fail(env, error, 400);
  if (!(await clientOk(env, officeId, out.client_id))) return fail(env, 'الجهة مش موجودة', 400);
  const r = await env.DB.prepare(
    `INSERT INTO re_projects (office_id, name, location, client_id, license_no, status, notes, created_by) VALUES (?,?,?,?,?,?,?,?)`
  ).bind(officeId, out.name, out.location ?? null, out.client_id ?? null, out.license_no ?? null, out.status || 'active', out.notes ?? null, authUser.user_id).run();
  await audit(env, { office_id: officeId, user_id: authUser.user_id, action: 'create', entity: 're_project', entity_id: r.meta.last_row_id, request });
  return ok(env, { id: r.meta.last_row_id }, 201);
}

async function getProject({ env, officeId, params, access }) {
  const no = gate(env, access); if (no) return no;
  const p = await getProj(env, officeId, toInt(params[0]));
  if (!p) return fail(env, 'المشروع مش موجود', 404);
  const cl = p.client_id ? await env.DB.prepare('SELECT name FROM clients WHERE id = ? AND office_id = ?').bind(p.client_id, officeId).first() : null;
  return ok(env, { ...p, client_name: cl?.name || null, stats: await projectStats(env, officeId, p.id, await officeToday(env, officeId)) });
}

async function projectStats(env, officeId, projectId, today) {
  const u = await env.DB.prepare(
    `SELECT status, COUNT(*) AS n, SUM(COALESCE(price, 0)) AS value FROM re_units WHERE office_id = ? AND project_id = ? AND deleted_at IS NULL GROUP BY status`
  ).bind(officeId, projectId).all();
  const p = await env.DB.prepare(
    `SELECT
       SUM(CASE WHEN status = 'paid' THEN amount ELSE 0 END) AS collected,
       SUM(CASE WHEN status = 'pending' THEN amount ELSE 0 END) AS outstanding,
       SUM(CASE WHEN status = 'pending' AND due_date < ? THEN amount ELSE 0 END) AS overdue_amount,
       SUM(CASE WHEN status = 'pending' AND due_date < ? THEN 1 ELSE 0 END) AS overdue,
       SUM(CASE WHEN status = 'bounced' THEN 1 ELSE 0 END) AS bounced,
       SUM(CASE WHEN status = 'bounced' THEN amount ELSE 0 END) AS bounced_amount,
       SUM(CASE WHEN status = 'bounced' AND case_id IS NOT NULL THEN 1 ELSE 0 END) AS bounced_cased
     FROM re_payments WHERE office_id = ? AND project_id = ? AND deleted_at IS NULL`
  ).bind(today, today, officeId, projectId).first();
  const units = Object.fromEntries(Object.keys(UNIT_STATUSES).map(k => [k, 0]));
  let total = 0, soldValue = 0;
  for (const r of u.results || []) {
    units[r.status] = Number(r.n); total += Number(r.n);
    if (r.status === 'sold' || r.status === 'delivered') soldValue += Number(r.value || 0);
  }
  const n = k => Math.round(Number(p?.[k] || 0) * 100) / 100;
  const due = n('collected') + n('outstanding');
  return {
    units_total: total, units, sold_value: Math.round(soldValue * 100) / 100,
    collected: n('collected'), outstanding: n('outstanding'), overdue: n('overdue'), overdue_amount: n('overdue_amount'),
    bounced: n('bounced'), bounced_amount: n('bounced_amount'), bounced_cased: n('bounced_cased'),
    collection_pct: due ? Math.round((n('collected') / due) * 100) : null,
  };
}

async function updateProject({ request, env, officeId, params, access, authUser }) {
  const no = gate(env, access, 'cases.edit'); if (no) return no;
  const id = toInt(params[0]);
  if (!(await getProj(env, officeId, id))) return fail(env, 'المشروع مش موجود', 404);
  const b = await safeJson(request); if (!b) return fail(env, 'JSON غلط', 400);
  const { out, error } = readProject(b, true); if (error) return fail(env, error, 400);
  if (out.client_id && !(await clientOk(env, officeId, out.client_id))) return fail(env, 'الجهة مش موجودة', 400);
  const keys = Object.keys(out); if (!keys.length) return fail(env, 'مفيش تغييرات', 400);
  await env.DB.prepare(`UPDATE re_projects SET ${keys.map(k => `${k} = ?`).join(', ')}, updated_at = datetime('now') WHERE id = ? AND office_id = ?`)
    .bind(...keys.map(k => out[k]), id, officeId).run();
  await audit(env, { office_id: officeId, user_id: authUser.user_id, action: 'update', entity: 're_project', entity_id: id, request, metadata: { fields: keys } });
  return ok(env, { id, updated: true });
}

async function deleteProject({ request, env, officeId, params, access, authUser }) {
  const no = gate(env, access, 'cases.delete'); if (no) return no;
  const id = toInt(params[0]);
  if (!(await getProj(env, officeId, id))) return fail(env, 'المشروع مش موجود', 404);
  // حذف ناعم للمشروع وكل وحداته وأقساطه (يترجع من قاعدة البيانات لو حصل غلط)
  await env.DB.batch([
    env.DB.prepare(`UPDATE re_payments SET deleted_at = datetime('now') WHERE office_id = ? AND project_id = ? AND deleted_at IS NULL`).bind(officeId, id),
    env.DB.prepare(`UPDATE re_units SET deleted_at = datetime('now') WHERE office_id = ? AND project_id = ? AND deleted_at IS NULL`).bind(officeId, id),
    env.DB.prepare(`UPDATE re_projects SET deleted_at = datetime('now') WHERE office_id = ? AND id = ?`).bind(officeId, id),
  ]);
  await audit(env, { office_id: officeId, user_id: authUser.user_id, action: 'delete', entity: 're_project', entity_id: id, request });
  return ok(env, { deleted: true });
}

// ======================= الوحدات =======================
async function listUnits({ env, officeId, url, access }) {
  const no = gate(env, access); if (no) return no;
  const q = url.searchParams;
  const today = await officeToday(env, officeId);
  let where = ' WHERE u.office_id = ? AND u.deleted_at IS NULL';
  const binds = [officeId];
  const pid = toInt(q.get('project_id'));
  if (pid) { where += ' AND u.project_id = ?'; binds.push(pid); }
  const st = q.get('status');
  if (st && UNIT_STATUSES[st]) { where += ' AND u.status = ?'; binds.push(st); }
  const f = q.get('filter');
  if (f === 'overdue') { where += ` AND EXISTS (SELECT 1 FROM re_payments x WHERE x.unit_id = u.id AND x.office_id = u.office_id AND x.deleted_at IS NULL AND x.status = 'pending' AND x.due_date < ?)`; binds.push(today); }
  if (f === 'bounced') where += ` AND EXISTS (SELECT 1 FROM re_payments x WHERE x.unit_id = u.id AND x.office_id = u.office_id AND x.deleted_at IS NULL AND x.status = 'bounced')`;
  const s = (q.get('q') || '').trim().slice(0, 80);
  if (s) { where += ' AND (u.code LIKE ? OR u.buyer_name LIKE ? OR u.buyer_phone LIKE ? OR u.building LIKE ? OR u.buyer_national_id = ?)'; const l = `%${s}%`; binds.push(l, l, l, l, s); }
  const page = Math.max(1, toInt(q.get('page')) || 1);
  const { results } = await env.DB.prepare(
    `SELECT u.id, u.project_id, u.code, u.building, u.floor, u.unit_type, u.area, u.price, u.status, u.buyer_name, u.buyer_phone,
            u.contract_date, u.delivery_date, u.contract_id, p.name AS project_name,
            (SELECT COUNT(*) FROM re_payments x WHERE x.unit_id = u.id AND x.office_id = u.office_id AND x.deleted_at IS NULL AND x.status = 'pending' AND x.due_date < ?) AS overdue,
            (SELECT COUNT(*) FROM re_payments x WHERE x.unit_id = u.id AND x.office_id = u.office_id AND x.deleted_at IS NULL AND x.status = 'bounced') AS bounced,
            (SELECT SUM(amount) FROM re_payments x WHERE x.unit_id = u.id AND x.office_id = u.office_id AND x.deleted_at IS NULL AND x.status = 'pending') AS outstanding
       FROM re_units u JOIN re_projects p ON p.id = u.project_id AND p.office_id = u.office_id AND p.deleted_at IS NULL
       ${where} ORDER BY p.name, u.building, CAST(u.code AS INTEGER), u.code LIMIT 51 OFFSET ?`
  ).bind(today, ...binds, (page - 1) * 50).all();
  return ok(env, { items: (results || []).slice(0, 50), more: (results || []).length > 50, today });
}

function readUnit(b, partial) {
  const out = {};
  if (!partial || b.code !== undefined) { const v = txt(b.code, 40); if (!v) return { error: 'اكتب رقم الوحدة' }; out.code = v; }
  for (const [k, n] of [['building', 40], ['floor', 20], ['buyer_name', 160], ['buyer_national_id', 30], ['buyer_phone', 30], ['buyer_address', 300], ['notes', 3000]]) {
    if (b[k] !== undefined) { const v = txt(b[k], n); if (v === undefined) return { error: 'نص طويل قوي' }; out[k] = v; }
  }
  if (b.unit_type !== undefined) { if (!TYPE_IDS.includes(b.unit_type)) return { error: 'نوع الوحدة مش معروف' }; out.unit_type = b.unit_type; }
  if (b.status !== undefined) { if (!UNIT_STATUSES[b.status]) return { error: 'حالة الوحدة مش معروفة' }; out.status = b.status; }
  for (const k of ['area', 'price']) if (b[k] !== undefined) { const v = num(b[k]); if (v === undefined) return { error: k === 'area' ? 'المساحة مش رقم' : 'السعر مش رقم' }; out[k] = v; }
  for (const k of ['contract_date', 'delivery_date']) if (b[k] !== undefined) { const v = date(b[k]); if (v === undefined) return { error: 'التاريخ مش مظبوط' }; out[k] = v; }
  if (b.contract_id !== undefined) out.contract_id = b.contract_id ? toInt(b.contract_id) : null;
  return { out };
}
async function contractOk(env, officeId, id) {
  if (!id) return true;
  return !!(await env.DB.prepare('SELECT id FROM contracts WHERE id = ? AND office_id = ? AND deleted_at IS NULL').bind(id, officeId).first());
}
const dupUnit = (env, officeId, projectId, building, code, exceptId = 0) =>
  env.DB.prepare(`SELECT id FROM re_units WHERE office_id = ? AND project_id = ? AND deleted_at IS NULL AND lower(code) = lower(?) AND COALESCE(lower(building), '') = COALESCE(lower(?), '') AND id != ?`)
    .bind(officeId, projectId, code, building ?? null, exceptId).first();

async function createUnit({ request, env, officeId, access, authUser }) {
  const no = gate(env, access, 'cases.create'); if (no) return no;
  const b = await safeJson(request); if (!b) return fail(env, 'JSON غلط', 400);
  const projectId = toInt(b.project_id);
  if (!projectId || !(await getProj(env, officeId, projectId))) return fail(env, 'اختار المشروع', 400);
  const { out, error } = readUnit(b, false); if (error) return fail(env, error, 400);
  if (!(await contractOk(env, officeId, out.contract_id))) return fail(env, 'العقد مش موجود', 400);
  if (await dupUnit(env, officeId, projectId, out.building, out.code)) return fail(env, `الوحدة ${out.code} موجودة في المشروع ده`, 409);
  if (!out.status) out.status = out.buyer_name ? 'sold' : 'available';
  const cols = ['office_id', 'project_id', 'created_by', ...Object.keys(out)];
  const r = await env.DB.prepare(`INSERT INTO re_units (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(',')})`)
    .bind(officeId, projectId, authUser.user_id, ...Object.values(out)).run();
  await audit(env, { office_id: officeId, user_id: authUser.user_id, action: 'create', entity: 're_unit', entity_id: r.meta.last_row_id, request });
  return ok(env, { id: r.meta.last_row_id }, 201);
}

async function getUnit({ env, officeId, params, access }) {
  const no = gate(env, access); if (no) return no;
  const u = await getUnitRow(env, officeId, toInt(params[0]));
  if (!u) return fail(env, 'الوحدة مش موجودة', 404);
  const p = await getProj(env, officeId, u.project_id);
  if (!p) return fail(env, 'الوحدة مش موجودة', 404);
  const { results } = await env.DB.prepare(
    `SELECT x.*, c.case_number FROM re_payments x LEFT JOIN cases c ON c.id = x.case_id AND c.office_id = x.office_id AND c.deleted_at IS NULL
      WHERE x.unit_id = ? AND x.office_id = ? AND x.deleted_at IS NULL ORDER BY x.due_date, x.id LIMIT 500`
  ).bind(u.id, officeId).all();
  const k = u.contract_id ? await env.DB.prepare('SELECT title FROM contracts WHERE id = ? AND office_id = ? AND deleted_at IS NULL').bind(u.contract_id, officeId).first() : null;
  const cl = p.client_id ? await env.DB.prepare('SELECT name FROM clients WHERE id = ? AND office_id = ?').bind(p.client_id, officeId).first() : null;
  return ok(env, {
    unit: { ...u, contract_title: k?.title || null },
    project: { id: p.id, name: p.name, location: p.location, client_id: p.client_id, client_name: cl?.name || null },
    payments: results || [], today: await officeToday(env, officeId),
    can_edit: can(access, 'cases.edit'), can_delete: can(access, 'cases.delete'), can_create: can(access, 'cases.create'),
  });
}

async function updateUnit({ request, env, officeId, params, access, authUser }) {
  const no = gate(env, access, 'cases.edit'); if (no) return no;
  const id = toInt(params[0]);
  const u = await getUnitRow(env, officeId, id);
  if (!u) return fail(env, 'الوحدة مش موجودة', 404);
  const b = await safeJson(request); if (!b) return fail(env, 'JSON غلط', 400);
  const { out, error } = readUnit(b, true); if (error) return fail(env, error, 400);
  if (b.project_id !== undefined && toInt(b.project_id) !== u.project_id) {
    if (!(await getProj(env, officeId, toInt(b.project_id)))) return fail(env, 'المشروع مش موجود', 400);
    out.project_id = toInt(b.project_id);
  }
  if (out.contract_id && !(await contractOk(env, officeId, out.contract_id))) return fail(env, 'العقد مش موجود', 400);
  const code = out.code ?? u.code, building = out.building !== undefined ? out.building : u.building;
  if ((out.code !== undefined || out.building !== undefined || out.project_id) && await dupUnit(env, officeId, out.project_id || u.project_id, building, code, id)) {
    return fail(env, `الوحدة ${code} موجودة في المشروع ده`, 409);
  }
  const keys = Object.keys(out); if (!keys.length) return fail(env, 'مفيش تغييرات', 400);
  const stmts = [env.DB.prepare(`UPDATE re_units SET ${keys.map(k => `${k} = ?`).join(', ')}, updated_at = datetime('now') WHERE id = ? AND office_id = ?`).bind(...keys.map(k => out[k]), id, officeId)];
  if (out.project_id) stmts.push(env.DB.prepare('UPDATE re_payments SET project_id = ? WHERE unit_id = ? AND office_id = ?').bind(out.project_id, id, officeId));
  await env.DB.batch(stmts);
  await audit(env, { office_id: officeId, user_id: authUser.user_id, action: 'update', entity: 're_unit', entity_id: id, request, metadata: { fields: keys } });
  return ok(env, { id, updated: true });
}

async function deleteUnit({ request, env, officeId, params, access, authUser }) {
  const no = gate(env, access, 'cases.delete'); if (no) return no;
  const id = toInt(params[0]);
  if (!(await getUnitRow(env, officeId, id))) return fail(env, 'الوحدة مش موجودة', 404);
  await env.DB.batch([
    env.DB.prepare(`UPDATE re_payments SET deleted_at = datetime('now') WHERE unit_id = ? AND office_id = ? AND deleted_at IS NULL`).bind(id, officeId),
    env.DB.prepare(`UPDATE re_units SET deleted_at = datetime('now') WHERE id = ? AND office_id = ?`).bind(id, officeId),
  ]);
  await audit(env, { office_id: officeId, user_id: authUser.user_id, action: 'delete', entity: 're_unit', entity_id: id, request });
  return ok(env, { deleted: true });
}

// استيراد وحدات من Excel (الواجهة بتقرا الملف وتبعت دفعات 200 صف) — الوحدة المتكررة بتتساب
async function importUnits({ request, env, officeId, access, authUser }) {
  const no = gate(env, access, 'cases.create'); if (no) return no;
  const b = await safeJson(request); if (!b) return fail(env, 'JSON غلط', 400);
  const projectId = toInt(b.project_id);
  if (!projectId || !(await getProj(env, officeId, projectId))) return fail(env, 'اختار المشروع', 400);
  const rows = Array.isArray(b.units) ? b.units : [];
  if (!rows.length) return fail(env, 'مفيش وحدات', 400);
  if (rows.length > CHUNK) return fail(env, `ابعت ${CHUNK} وحدة بالكتير في المرة`, 400);
  const batch = /^reimp_[\w-]{6,40}$/.test(b.batch || '') ? b.batch : `reimp_${crypto.randomUUID().slice(0, 12)}`;
  const cnt = await env.DB.prepare('SELECT COUNT(*) AS n FROM re_units WHERE office_id = ? AND deleted_at IS NULL').bind(officeId).first();
  if (Number(cnt?.n || 0) + rows.length > 20000) return fail(env, 'وصلت للحد الأقصى للوحدات (20,000) — كلمنا نزوّده', 400);
  const { results: existing } = await env.DB.prepare(
    `SELECT lower(code) AS c, COALESCE(lower(building), '') AS bl FROM re_units WHERE office_id = ? AND project_id = ? AND deleted_at IS NULL`
  ).bind(officeId, projectId).all();
  const seen = new Set((existing || []).map(r => `${r.bl}|${r.c}`));
  const ins = [], skipped = [], errors = [];
  rows.forEach((raw, i) => {
    const { out, error } = readUnit(raw || {}, false);
    if (error) return errors.push({ index: i, msg: error });
    const key = `${(out.building || '').toLowerCase()}|${out.code.toLowerCase()}`;
    if (seen.has(key)) return skipped.push({ index: i, code: out.code });
    seen.add(key);
    if (!out.status) out.status = out.buyer_name ? 'sold' : 'available';
    delete out.contract_id; delete out.notes;
    const cols = ['office_id', 'project_id', 'created_by', 'import_batch', ...Object.keys(out)];
    ins.push(env.DB.prepare(`INSERT INTO re_units (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(',')})`)
      .bind(officeId, projectId, authUser.user_id, batch, ...Object.values(out)));
  });
  if (ins.length) await env.DB.batch(ins);
  await audit(env, { office_id: officeId, user_id: authUser.user_id, action: 'import', entity: 're_unit', entity_id: projectId, request, metadata: { batch, created: ins.length, skipped: skipped.length } });
  return ok(env, { batch, created: ins.length, skipped, errors }, 201);
}

async function undoImport({ request, env, officeId, params, access, authUser }) {
  const no = gate(env, access, 'cases.delete'); if (no) return no;
  const batch = params[0];
  // بيتلغي بس الوحدات اللي لسه ملهاش أقساط (اللي اتسجل عليها حاجة بتفضل)
  const r = await env.DB.prepare(
    `UPDATE re_units SET deleted_at = datetime('now') WHERE office_id = ? AND import_batch = ? AND deleted_at IS NULL
       AND NOT EXISTS (SELECT 1 FROM re_payments x WHERE x.unit_id = re_units.id AND x.deleted_at IS NULL)`
  ).bind(officeId, batch).run();
  await audit(env, { office_id: officeId, user_id: authUser.user_id, action: 'delete', entity: 're_unit', entity_id: null, request, metadata: { undo_batch: batch, removed: r.meta.changes } });
  return ok(env, { removed: r.meta.changes });
}

// ======================= الأقساط والشيكات =======================
function readPayment(b, partial) {
  const out = {};
  if (!partial || b.amount !== undefined) { const v = num(b.amount); if (!v) return { error: 'اكتب المبلغ' }; out.amount = v; }
  if (!partial || b.due_date !== undefined) { if (!isISO(b.due_date)) return { error: 'تاريخ الاستحقاق مش مظبوط' }; out.due_date = b.due_date; }
  if (b.kind !== undefined || !partial) { const k = b.kind || 'cheque'; if (!KIND_IDS.includes(k)) return { error: 'نوع الدفعة مش معروف' }; out.kind = k; }
  for (const [k, n] of [['cheque_no', 40], ['bank', 80], ['notes', 1000], ['bounce_reason', 200]]) {
    if (b[k] !== undefined) { const v = txt(b[k], n); if (v === undefined) return { error: 'نص طويل قوي' }; out[k] = v; }
  }
  return { out };
}

async function addPayments({ request, env, officeId, params, access, authUser }) {
  const no = gate(env, access, 'cases.edit'); if (no) return no;
  const u = await getUnitRow(env, officeId, toInt(params[0]));
  if (!u) return fail(env, 'الوحدة مش موجودة', 404);
  const b = await safeJson(request); if (!b) return fail(env, 'JSON غلط', 400);
  const items = Array.isArray(b.items) ? b.items : [b];
  if (!items.length || items.length > MAX_SCHEDULE + 1) return fail(env, `من 1 لـ ${MAX_SCHEDULE} دفعة`, 400);
  const cnt = await env.DB.prepare('SELECT COUNT(*) AS n FROM re_payments WHERE unit_id = ? AND office_id = ? AND deleted_at IS NULL').bind(u.id, officeId).first();
  if (Number(cnt?.n || 0) + items.length > 600) return fail(env, 'الوحدة فيها دفعات كتير قوي (أقصى حاجة 600)', 400);
  const stmts = [];
  for (const [i, raw] of items.entries()) {
    const { out, error } = readPayment(raw || {}, false);
    if (error) return fail(env, items.length > 1 ? `الدفعة رقم ${i + 1}: ${error}` : error, 400);
    stmts.push(env.DB.prepare(
      `INSERT INTO re_payments (office_id, project_id, unit_id, kind, amount, due_date, cheque_no, bank, notes, created_by) VALUES (?,?,?,?,?,?,?,?,?,?)`
    ).bind(officeId, u.project_id, u.id, out.kind, out.amount, out.due_date, out.cheque_no ?? null, out.bank ?? null, out.notes ?? null, authUser.user_id));
  }
  for (let i = 0; i < stmts.length; i += 100) await env.DB.batch(stmts.slice(i, i + 100));
  await audit(env, { office_id: officeId, user_id: authUser.user_id, action: 'create', entity: 're_payment', entity_id: u.id, request, metadata: { count: stmts.length } });
  return ok(env, { created: stmts.length }, 201);
}

async function listPayments({ env, officeId, url, access }) {
  const no = gate(env, access); if (no) return no;
  const q = url.searchParams;
  const today = await officeToday(env, officeId);
  let where = ' WHERE x.office_id = ? AND x.deleted_at IS NULL';
  const binds = [officeId];
  const pid = toInt(q.get('project_id'));
  if (pid) { where += ' AND x.project_id = ?'; binds.push(pid); }
  const f = q.get('filter') || 'upcoming';
  const ORDER = { bounced: 'x.bounced_at DESC, x.id DESC', paid: 'x.paid_at DESC, x.id DESC' };
  if (f === 'today') { where += ` AND x.status = 'pending' AND x.due_date = ?`; binds.push(today); }
  else if (f === 'week') { where += ` AND x.status = 'pending' AND x.due_date >= ? AND x.due_date <= ?`; binds.push(today, addDays(today, 7)); }
  else if (f === 'month') { where += ` AND x.status = 'pending' AND x.due_date >= ? AND x.due_date <= ?`; binds.push(today, addDays(today, 31)); }
  else if (f === 'overdue') { where += ` AND x.status = 'pending' AND x.due_date < ?`; binds.push(today); }
  else if (f === 'bounced') where += ` AND x.status = 'bounced'`;
  else if (f === 'bounced_open') where += ` AND x.status = 'bounced' AND x.case_id IS NULL`;
  else if (f === 'paid') where += ` AND x.status = 'paid'`;
  else { where += ` AND x.status = 'pending' AND x.due_date >= ?`; binds.push(today); }
  const s = (q.get('q') || '').trim().slice(0, 80);
  if (s) { where += ' AND (x.cheque_no LIKE ? OR u.buyer_name LIKE ? OR u.code LIKE ?)'; const l = `%${s}%`; binds.push(l, l, l); }
  const page = Math.max(1, toInt(q.get('page')) || 1);
  const { results } = await env.DB.prepare(
    `SELECT x.id, x.unit_id, x.project_id, x.kind, x.amount, x.due_date, x.cheque_no, x.bank, x.status, x.paid_at, x.bounced_at, x.bounce_reason,
            x.notice_at, x.case_id, u.code, u.building, u.buyer_name, u.buyer_phone, p.name AS project_name, c.case_number
       FROM re_payments x
       JOIN re_units u ON u.id = x.unit_id AND u.office_id = x.office_id AND u.deleted_at IS NULL
       JOIN re_projects p ON p.id = x.project_id AND p.office_id = x.office_id AND p.deleted_at IS NULL
       LEFT JOIN cases c ON c.id = x.case_id AND c.office_id = x.office_id AND c.deleted_at IS NULL
       ${where} ORDER BY ${ORDER[f] || 'x.due_date, x.id'} LIMIT 101 OFFSET ?`
  ).bind(...binds, (page - 1) * 100).all();
  const items = (results || []).slice(0, 100);
  return ok(env, { items, more: (results || []).length > 100, today, total: Math.round(items.reduce((a, x) => a + Number(x.amount || 0), 0) * 100) / 100 });
}

/** تغيير الحالة: اتحصّل / ارتد / ملغي / رجوع مستحق — بيظبط التواريخ */
function statusSql(to, today, reason) {
  if (to === 'paid') return { sql: `status = 'paid', paid_at = COALESCE(?, date('now')), bounced_at = NULL`, binds: [today] };
  if (to === 'bounced') return { sql: `status = 'bounced', bounced_at = COALESCE(?, date('now')), paid_at = NULL, bounce_reason = COALESCE(?, bounce_reason)`, binds: [today, reason] };
  if (to === 'cancelled') return { sql: `status = 'cancelled', paid_at = NULL`, binds: [] };
  return { sql: `status = 'pending', paid_at = NULL, bounced_at = NULL`, binds: [] };
}

async function updatePayment({ request, env, officeId, params, access, authUser }) {
  const no = gate(env, access, 'cases.edit'); if (no) return no;
  const id = toInt(params[0]);
  const x = await env.DB.prepare('SELECT * FROM re_payments WHERE id = ? AND office_id = ? AND deleted_at IS NULL').bind(id, officeId).first();
  if (!x) return fail(env, 'الدفعة مش موجودة', 404);
  const b = await safeJson(request); if (!b) return fail(env, 'JSON غلط', 400);
  const { out, error } = readPayment(b, true); if (error) return fail(env, error, 400);
  const sets = Object.keys(out).map(k => `${k} = ?`), binds = Object.values(out);
  if (b.status !== undefined) {
    if (!PAY_STATUSES[b.status]) return fail(env, 'الحالة مش معروفة', 400);
    if (x.case_id && b.status !== 'bounced') return fail(env, 'الشيك ده ليه قضية — افصل القضية الأول', 400);
    const d = b.date && isISO(b.date) ? b.date : await officeToday(env, officeId);
    const st = statusSql(b.status, d, out.bounce_reason ?? null);
    sets.push(st.sql); binds.push(...st.binds);
  }
  if (b.notice_at !== undefined) { const v = date(b.notice_at); if (v === undefined) return fail(env, 'تاريخ الإنذار مش مظبوط', 400); sets.push('notice_at = ?'); binds.push(v); }
  if (b.case_id !== undefined) {
    const cid = b.case_id ? toInt(b.case_id) : null;
    if (cid && !(await env.DB.prepare('SELECT id FROM cases WHERE id = ? AND office_id = ? AND deleted_at IS NULL').bind(cid, officeId).first())) return fail(env, 'القضية مش موجودة', 400);
    sets.push('case_id = ?'); binds.push(cid);
  }
  if (!sets.length) return fail(env, 'مفيش تغييرات', 400);
  await env.DB.prepare(`UPDATE re_payments SET ${sets.join(', ')}, updated_at = datetime('now') WHERE id = ? AND office_id = ?`).bind(...binds, id, officeId).run();
  await audit(env, { office_id: officeId, user_id: authUser.user_id, action: 'update', entity: 're_payment', entity_id: id, request, metadata: { status: b.status ? { from: x.status, to: b.status } : undefined } });
  return ok(env, { id, updated: true });
}

async function bulkStatus({ request, env, officeId, access, authUser }) {
  const no = gate(env, access, 'cases.edit'); if (no) return no;
  const b = await safeJson(request); if (!b) return fail(env, 'JSON غلط', 400);
  const ids = [...new Set((Array.isArray(b.ids) ? b.ids : []).map(toInt).filter(Boolean))];
  if (!ids.length || ids.length > 200) return fail(env, 'اختار من 1 لـ 200 دفعة', 400);
  if (!['paid', 'bounced', 'pending', 'cancelled'].includes(b.status)) return fail(env, 'الحالة مش معروفة', 400);
  const d = b.date && isISO(b.date) ? b.date : await officeToday(env, officeId);
  const st = statusSql(b.status, d, txt(b.bounce_reason, 200) ?? null);
  const r = await env.DB.prepare(
    `UPDATE re_payments SET ${st.sql}, updated_at = datetime('now') WHERE office_id = ? AND deleted_at IS NULL AND case_id IS NULL AND id IN (${ids.map(() => '?').join(',')})`
  ).bind(...st.binds, officeId, ...ids).run();
  await audit(env, { office_id: officeId, user_id: authUser.user_id, action: 'update', entity: 're_payment', entity_id: null, request, metadata: { bulk: ids.length, status: b.status } });
  return ok(env, { updated: r.meta.changes });
}

async function deletePayment({ request, env, officeId, params, access, authUser }) {
  const no = gate(env, access, 'cases.delete'); if (no) return no;
  const id = toInt(params[0]);
  const r = await env.DB.prepare(`UPDATE re_payments SET deleted_at = datetime('now') WHERE id = ? AND office_id = ? AND deleted_at IS NULL`).bind(id, officeId).run();
  if (!r.meta.changes) return fail(env, 'الدفعة مش موجودة', 404);
  await audit(env, { office_id: officeId, user_id: authUser.user_id, action: 'delete', entity: 're_payment', entity_id: id, request });
  return ok(env, { deleted: true });
}

// ======================= قضايا الشيكات المرتدة دفعة واحدة =======================
// قضية لكل مشتري (وحدة) فيها كل شيكاته المرتدة المختارة. الموكل = الجهة المالكة للمشروع.
async function casesFromBounced({ request, env, officeId, access, authUser }) {
  const no = gate(env, access, 'cases.create'); if (no) return no;
  const b = await safeJson(request); if (!b) return fail(env, 'JSON غلط', 400);
  const ids = [...new Set((Array.isArray(b.payment_ids) ? b.payment_ids : []).map(toInt).filter(Boolean))];
  if (!ids.length || ids.length > 200) return fail(env, 'اختار الشيكات المرتدة (لحد 200)', 400);
  const { results } = await env.DB.prepare(
    `SELECT x.id, x.amount, x.due_date, x.cheque_no, x.bank, x.unit_id, u.code, u.building, u.buyer_name, p.name AS project_name, p.client_id, p.id AS project_id
       FROM re_payments x JOIN re_units u ON u.id = x.unit_id AND u.office_id = x.office_id
       JOIN re_projects p ON p.id = x.project_id AND p.office_id = x.office_id
      WHERE x.office_id = ? AND x.deleted_at IS NULL AND x.status = 'bounced' AND x.case_id IS NULL AND x.id IN (${ids.map(() => '?').join(',')})`
  ).bind(officeId, ...ids).all();
  const rows = results || [];
  if (!rows.length) return fail(env, 'مفيش شيكات مرتدة من غير قضية في اللي اخترته', 400);
  const groups = new Map();
  for (const r of rows) { if (!groups.has(r.unit_id)) groups.set(r.unit_id, []); groups.get(r.unit_id).push(r); }
  if (groups.size > MAX_CASES) return fail(env, `أقصى حاجة ${MAX_CASES} قضية في المرة — اختار شيكات أقل`, 400);
  const cnt = await env.DB.prepare('SELECT COUNT(*) AS c FROM cases WHERE office_id = ? AND deleted_at IS NULL').bind(officeId).first();
  const limitFail = await requireLimit(env, officeId, 'max_cases', Number(cnt?.c || 0) + groups.size - 1);
  if (limitFail) return limitFail;
  const country = await officeCountry(env, officeId).catch(() => 'EG');
  const sa = country === 'SA';
  const caseType = txt(b.case_type, 60) || (sa ? 'تنفيذ' : 'شيكات وإيصالات أمانة');
  const degree = txt(b.degree, 60) || (sa ? null : 'جنح');
  const court = txt(b.court, 120) ?? null;
  const cur = sa ? 'ريال' : 'جنيه';
  const created = [];
  for (const [unitId, list] of groups) {
    const total = Math.round(list.reduce((s, r) => s + Number(r.amount || 0), 0) * 100) / 100;
    const first = list[0];
    const chq = list.map(r => `شيك رقم ${r.cheque_no || '—'}${r.bank ? ' على ' + r.bank : ''} بتاريخ ${r.due_date} بمبلغ ${Number(r.amount).toLocaleString('en-US')} ${cur}`).join('\n');
    const subject = `${sa ? 'تنفيذ' : 'إصدار'} ${list.length > 1 ? `${list.length} شيكات` : 'شيك'} بدون رصيد — ${first.buyer_name || 'المشتري'} — وحدة ${first.code}${first.building ? ' مبنى ' + first.building : ''} — ${first.project_name}\n${chq}`;
    const r = await env.DB.prepare(
      `INSERT INTO cases (office_id, client_id, case_number, court, degree, case_type, opponent_name, client_role, subject, claim_amount) VALUES (?,?,?,?,?,?,?,?,?,?)`
    ).bind(officeId, first.client_id || null, null, court, degree, caseType, first.buyer_name || null, sa ? 'طالب التنفيذ' : 'مدعي بالحق المدني', subject.slice(0, 2000), total).run();
    const caseId = r.meta.last_row_id;
    await env.DB.batch([
      env.DB.prepare('INSERT OR IGNORE INTO case_members (office_id, case_id, user_id) VALUES (?,?,?)').bind(officeId, caseId, authUser.user_id),
      env.DB.prepare(`UPDATE re_payments SET case_id = ?, updated_at = datetime('now') WHERE office_id = ? AND id IN (${list.map(() => '?').join(',')})`).bind(caseId, officeId, ...list.map(x => x.id)),
    ]);
    await audit(env, { office_id: officeId, user_id: authUser.user_id, action: 'create', entity: 'case', entity_id: caseId, request, metadata: { from_bounced: list.map(x => x.id) } });
    created.push({ case_id: caseId, unit_id: unitId, buyer_name: first.buyer_name, cheques: list.length, amount: total });
  }
  await createNotification(env, {
    officeId, userId: null, type: 'case_created', title: `⚖️ ${created.length} قضية شيكات جديدة`,
    body: `اتفتحت من الشيكات المرتدة (${rows.length} شيك)`, link: '#cases', icon: '⚖️', priority: 'normal',
  }).catch(() => null);
  return ok(env, { created, cheques: rows.length, skipped: ids.length - rows.length }, 201);
}

// ======================= تقرير المشروعات =======================
async function report({ env, officeId, url, access }) {
  const no = gate(env, access); if (no) return no;
  const today = await officeToday(env, officeId);
  const pid = toInt(url.searchParams.get('project_id'));
  const { results: projects } = await env.DB.prepare(
    `SELECT id, name, location, status FROM re_projects WHERE office_id = ? AND deleted_at IS NULL${pid ? ' AND id = ?' : ''} ORDER BY name LIMIT 100`
  ).bind(officeId, ...(pid ? [pid] : [])).all();
  const out = [];
  for (const p of projects || []) out.push({ ...p, ...(await projectStats(env, officeId, p.id, today)) });
  // أعمار المتأخرات (كل المشروعات أو المشروع المختار)
  const aging = await env.DB.prepare(
    `SELECT
       SUM(CASE WHEN julianday(?) - julianday(due_date) BETWEEN 1 AND 30 THEN amount ELSE 0 END) AS d30,
       SUM(CASE WHEN julianday(?) - julianday(due_date) BETWEEN 31 AND 90 THEN amount ELSE 0 END) AS d90,
       SUM(CASE WHEN julianday(?) - julianday(due_date) > 90 THEN amount ELSE 0 END) AS d90plus
     FROM re_payments WHERE office_id = ? AND deleted_at IS NULL AND status = 'pending' AND due_date < ?${pid ? ' AND project_id = ?' : ''}`
  ).bind(today, today, today, officeId, today, ...(pid ? [pid] : [])).first();
  const r2 = v => Math.round(Number(v || 0) * 100) / 100;
  return ok(env, { today, projects: out, aging: { d30: r2(aging?.d30), d90: r2(aging?.d90), d90plus: r2(aging?.d90plus) } });
}

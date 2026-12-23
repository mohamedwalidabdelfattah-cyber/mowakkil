// worker/routes/papers.js
// التوكيلات (بتاريخ انتهاء + تنبيه قبلها) وملفات التنفيذ بمراحلها وأوراق المحضرين لحد ما الإعلان يتم.
// جداول جديدة بس (migrations/075_papers.sql) — مفيش حاجة بتتغير في القضايا أو الموكلين الموجودين.
import { ok, fail } from '../lib/response.js';
import { audit } from '../lib/audit.js';
import { isStr, toInt, safeJson } from '../lib/validation.js';
import { canAccessCase } from '../lib/permissions.js';
import { refsError } from '../lib/ownership.js';
import { officeToday } from '../lib/today.js';
import { POA_TYPE_IDS, EXEC_STAGE_IDS, PAPER_TYPE_IDS, PAPER_STATUS_IDS, isISODate, poaWarning } from '../../web/js/papers.js';

export const routes = [
  { method: 'GET',    path: '/api/poas',                         handler: req => list(req, 'poa') },
  { method: 'POST',   path: '/api/poas',                         handler: req => create(req, 'poa') },
  { method: 'PATCH',  path: /^\/api\/poas\/(\d+)$/,              handler: req => update(req, 'poa') },
  { method: 'DELETE', path: /^\/api\/poas\/(\d+)$/,              handler: req => remove(req, 'poa') },
  { method: 'GET',    path: '/api/executions',                   handler: req => list(req, 'exec') },
  { method: 'POST',   path: '/api/executions',                   handler: req => create(req, 'exec') },
  { method: 'PATCH',  path: /^\/api\/executions\/(\d+)$/,        handler: req => update(req, 'exec') },
  { method: 'DELETE', path: /^\/api\/executions\/(\d+)$/,        handler: req => remove(req, 'exec') },
  { method: 'GET',    path: '/api/service-papers',               handler: req => list(req, 'paper') },
  { method: 'POST',   path: '/api/service-papers',               handler: req => create(req, 'paper') },
  { method: 'PATCH',  path: /^\/api\/service-papers\/(\d+)$/,    handler: req => update(req, 'paper') },
  { method: 'DELETE', path: /^\/api\/service-papers\/(\d+)$/,    handler: req => remove(req, 'paper') },
];

const txt = (v, n) => (isStr(v, n) && v.trim() ? v.trim() : null);
const date = v => (v === null || v === '' ? null : isISODate(v) ? v : undefined);
const num = v => (v === null || v === '' || v === undefined ? null : Number.isFinite(Number(v)) && Number(v) >= 0 ? Number(v) : undefined);

// كل نوع: الجدول، والكيان في السجل، والخانات (اسم → قارئ بيرجّع undefined لو القيمة غلط)
const KINDS = {
  poa: {
    table: 'poas', entity: 'poa', owner: 'client', notFound: 'التوكيل مش موجود',
    fields: {
      poa_number: v => txt(v, 100), notary_office: v => txt(v, 200),
      poa_type: v => (POA_TYPE_IDS.includes(v) ? v : undefined),
      issue_date: date, expiry_date: date, revoked_at: date, notes: v => txt(v, 2000),
    },
    required: b => (!b.poa_number && !b.notary_office ? 'اكتب رقم التوكيل أو مكتب التوثيق' : null),
  },
  exec: {
    table: 'executions', entity: 'execution', owner: 'case', notFound: 'ملف التنفيذ مش موجود',
    fields: {
      exec_number: v => txt(v, 100), exec_office: v => txt(v, 200),
      stage: v => (EXEC_STAGE_IDS.includes(v) ? v : undefined),
      amount: num, opened_date: date, next_date: date, notes: v => txt(v, 2000),
    },
    required: () => null,
  },
  paper: {
    table: 'service_papers', entity: 'service_paper', owner: 'case', notFound: 'الورقة مش موجودة',
    fields: {
      paper_type: v => (PAPER_TYPE_IDS.includes(v) ? v : undefined),
      recipient: v => txt(v, 200), bailiff_office: v => txt(v, 200), sent_date: date,
      status: v => (PAPER_STATUS_IDS.includes(v) ? v : undefined),
      served_date: date, return_reason: v => txt(v, 500), notes: v => txt(v, 2000),
    },
    required: () => null,
  },
};

function readFields(k, b) {
  const out = {};
  for (const [f, read] of Object.entries(k.fields)) {
    if (b[f] === undefined) continue;
    const v = read(b[f]);
    if (v === undefined) return { error: `قيمة «${f}» غلط` };
    out[f] = v;
  }
  return { out };
}

// «المكلّف بيها بس»: التنفيذ والأوراق في قضاياه، والتوكيلات لموكلين قضاياه أو اللي هو سجّلها
function scope(k, access, authUser, alias) {
  if (access?.scope !== 'assigned') return { sql: '', binds: [] };
  const mine = 'SELECT case_id FROM case_members WHERE user_id = ? AND office_id = ?';
  if (k.owner === 'case') return { sql: ` AND ${alias}.case_id IN (${mine})`, binds: [authUser.user_id, authUser.office_id] };
  return {
    sql: ` AND (${alias}.client_id IN (SELECT client_id FROM cases WHERE id IN (${mine})) OR ${alias}.created_by = ?)`,
    binds: [authUser.user_id, authUser.office_id, authUser.user_id],
  };
}

async function getRow(env, k, officeId, access, authUser, id) {
  const sc = scope(k, access, authUser, 't');
  return env.DB.prepare(`SELECT t.* FROM ${k.table} t WHERE t.id = ? AND t.office_id = ? AND t.deleted_at IS NULL${sc.sql}`)
    .bind(id, officeId, ...sc.binds).first();
}

async function list({ env, officeId, url, access, authUser }, kind) {
  const k = KINDS[kind];
  const sc = scope(k, access, authUser, 't');
  const caseId = toInt(url.searchParams.get('case_id'));
  const clientId = toInt(url.searchParams.get('client_id'));
  let q = k.owner === 'case'
    ? `SELECT t.*, c.case_number, c.court, cl.name AS client_name FROM ${k.table} t
       JOIN cases c ON c.id = t.case_id AND c.office_id = t.office_id AND c.deleted_at IS NULL
       LEFT JOIN clients cl ON cl.id = c.client_id
       WHERE t.office_id = ? AND t.deleted_at IS NULL${sc.sql}`
    : `SELECT t.*, cl.name AS client_name FROM ${k.table} t
       JOIN clients cl ON cl.id = t.client_id AND cl.office_id = t.office_id AND cl.deleted_at IS NULL
       WHERE t.office_id = ? AND t.deleted_at IS NULL${sc.sql}`;
  const binds = [officeId, ...sc.binds];
  if (caseId && k.owner === 'case') { q += ' AND t.case_id = ?'; binds.push(caseId); }
  if (clientId) { q += k.owner === 'case' ? ' AND c.client_id = ?' : ' AND t.client_id = ?'; binds.push(clientId); }
  q += kind === 'poa' ? ' ORDER BY t.revoked_at IS NOT NULL, t.expiry_date IS NULL, t.expiry_date ASC, t.id DESC LIMIT 500'
    : kind === 'paper' ? " ORDER BY CASE t.status WHEN 'served' THEN 1 ELSE 0 END, t.sent_date ASC, t.id DESC LIMIT 500"
    : " ORDER BY CASE t.stage WHEN 'done' THEN 1 ELSE 0 END, t.next_date IS NULL, t.next_date ASC, t.id DESC LIMIT 500";
  const { results } = await env.DB.prepare(q).bind(...binds).all();
  return ok(env, { today: await officeToday(env, officeId), items: results || [] });
}

async function create({ request, env, officeId, authUser, access }, kind) {
  const k = KINDS[kind];
  const b = await safeJson(request);
  if (!b) return fail(env, 'بيانات غير صالحة', 400);
  const caseId = k.owner === 'case' ? toInt(b.case_id) : null;
  const clientId = k.owner === 'client' ? toInt(b.client_id) : null;
  if (k.owner === 'case' && !caseId) return fail(env, 'اختار القضية', 400);
  if (k.owner === 'client' && !clientId) return fail(env, 'اختار الموكل', 400);
  { const e = await refsError(env, officeId, { caseId, clientId }); if (e) return fail(env, e, 400); }
  if (caseId && !(await canAccessCase(env, access, authUser, caseId))) return fail(env, 'القضية مش موجودة', 400);
  const r = readFields(k, b);
  if (r.error) return fail(env, r.error, 400);
  const miss = k.required(r.out);
  if (miss) return fail(env, miss, 400);
  if (kind === 'paper' && !r.out.sent_date) r.out.sent_date = await officeToday(env, officeId);
  const cols = Object.keys(r.out);
  const ins = await env.DB.prepare(
    `INSERT INTO ${k.table} (office_id, ${k.owner}_id, created_by${cols.map(c => ', ' + c).join('')}) VALUES (?, ?, ?${cols.map(() => ', ?').join('')})`
  ).bind(officeId, caseId || clientId, authUser.user_id, ...cols.map(c => r.out[c])).run();
  const id = ins.meta.last_row_id;
  await audit(env, { office_id: officeId, user_id: authUser.user_id, action: 'create', entity: k.entity, entity_id: id, request });
  return ok(env, { id }, 201);
}

async function update({ request, env, officeId, authUser, access, params }, kind) {
  const k = KINDS[kind];
  const id = toInt(params[0]);
  const row = await getRow(env, k, officeId, access, authUser, id);
  if (!row) return fail(env, k.notFound, 404);
  const b = await safeJson(request);
  if (!b) return fail(env, 'بيانات غير صالحة', 400);
  const r = readFields(k, b);
  if (r.error) return fail(env, r.error, 400);
  if (kind === 'poa' && k.required({ ...row, ...r.out })) return fail(env, k.required({}), 400);
  // الورقة اتعلنت من غير تاريخ → النهارده
  if (kind === 'paper' && r.out.status === 'served' && !r.out.served_date && !row.served_date) r.out.served_date = await officeToday(env, officeId);
  const cols = Object.keys(r.out);
  if (!cols.length) return ok(env, { id, updated: false });
  await env.DB.prepare(`UPDATE ${k.table} SET ${cols.map(c => c + ' = ?').join(', ')}, updated_at = datetime('now') WHERE id = ? AND office_id = ?`)
    .bind(...cols.map(c => r.out[c]), id, officeId).run();
  await audit(env, { office_id: officeId, user_id: authUser.user_id, action: 'update', entity: k.entity, entity_id: id, metadata: { fields: cols }, request });
  return ok(env, { id, updated: true });
}

async function remove({ request, env, officeId, authUser, access, params }, kind) {
  const k = KINDS[kind];
  const id = toInt(params[0]);
  const row = await getRow(env, k, officeId, access, authUser, id);
  if (!row) return fail(env, k.notFound, 404);
  await env.DB.prepare(`UPDATE ${k.table} SET deleted_at = datetime('now') WHERE id = ? AND office_id = ?`).bind(id, officeId).run();
  await audit(env, { office_id: officeId, user_id: authUser.user_id, action: 'delete', entity: k.entity, entity_id: id, request });
  return ok(env, { deleted: true });
}

/** تحذير للقضية الجديدة: الموكل توكيلاته المتسجلة كلها منتهية (لو مالوش توكيلات متسجلة = مفيش تحذير) */
export async function casePoaWarning(env, officeId, clientId) {
  if (!clientId) return null;
  const { results } = await env.DB.prepare(
    'SELECT p.expiry_date, p.revoked_at, cl.name FROM poas p JOIN clients cl ON cl.id = p.client_id WHERE p.office_id = ? AND p.client_id = ? AND p.deleted_at IS NULL LIMIT 50'
  ).bind(officeId, clientId).all();
  if (!results?.length) return null;
  return poaWarning(results, await officeToday(env, officeId), results[0].name);
}

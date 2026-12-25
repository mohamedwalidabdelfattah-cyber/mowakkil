// worker/routes/contracts.js
// سجل العقود لحسابات الشركات: البيانات، والمراحل (مسودة ← مراجعة ← معتمد ← اتوقّع ← ساري ← انتهى/اتفسخ)،
// والنسخ، وتاريخ كل حركة، والتجديد. حساب المكتب (firm) مالوش أي مسار هنا — بيرجع 404.
// جداول جديدة بس (migrations/084_contracts.sql).
import { ok, fail } from '../lib/response.js';
import { audit } from '../lib/audit.js';
import { isStr, toInt, safeJson } from '../lib/validation.js';
import { contractScope, canApproveContract, canAccessCase, can } from '../lib/permissions.js';
import { refsError } from '../lib/ownership.js';
import { officeToday } from '../lib/today.js';
import { checkLimit } from '../middleware/feature-gate.js';
import { createNotification } from './notifications.js';
import { dupKey, CONTRACT_IMPORT_CHUNK } from '../../web/js/contract-import.js';
import {
  CONTRACT_TYPE_IDS, CONTRACT_STATUS_IDS, OPEN_STATUSES, canTransition, isISODate,
  noticeDate, addDaysISO, addMonthsISO,
} from '../../web/js/contracts.js';

export const routes = [
  { method: 'GET',    path: '/api/contracts/summary',                 handler: summary },
  { method: 'POST',   path: '/api/contracts/import',                  handler: importContracts },
  { method: 'GET',    path: '/api/contracts/imports',                 handler: listImports },
  { method: 'DELETE', path: /^\/api\/contracts\/import\/(imp_[a-z0-9]{6,40})$/, handler: undoImport },
  { method: 'GET',    path: '/api/contracts',                         handler: list },
  { method: 'POST',   path: '/api/contracts',                         handler: create },
  { method: 'GET',    path: /^\/api\/contracts\/(\d+)$/,              handler: getOne },
  { method: 'PATCH',  path: /^\/api\/contracts\/(\d+)$/,              handler: update },
  { method: 'DELETE', path: /^\/api\/contracts\/(\d+)$/,              handler: remove },
  { method: 'POST',   path: /^\/api\/contracts\/(\d+)\/status$/,      handler: changeStatus },
  { method: 'POST',   path: /^\/api\/contracts\/(\d+)\/renew$/,       handler: renew },
  { method: 'POST',   path: /^\/api\/contracts\/(\d+)\/versions$/,    handler: addVersion },
];

const PAGE = 50;
const companyOnly = (env, access) => (access?.orgType === 'company' ? null : fail(env, 'not found', 404));
const txt = (v, n) => (v == null || String(v).trim() === '' ? null : isStr(String(v).trim(), n) ? String(v).trim() : undefined);
const date = v => (v === null || v === '' || v === undefined ? null : isISODate(v) ? v : undefined);
const money = v => (v === null || v === '' || v === undefined ? null : Number.isFinite(Number(v)) && Number(v) >= 0 ? Number(v) : undefined);
const posInt = (v, max) => {
  if (v === null || v === '' || v === undefined) return null;
  const n = Number(v);
  return Number.isInteger(n) && n > 0 && n <= max ? n : undefined;
};
const idOrNull = v => (v === null || v === '' || v === undefined ? null : toInt(v) || undefined);

const FIELDS = {
  title: v => txt(v, 300),
  contract_type: v => (v === null || v === '' ? null : CONTRACT_TYPE_IDS.includes(v) ? v : undefined),
  client_id: idOrNull,
  counterparty: v => txt(v, 300),
  value: money,
  currency: v => (v === null || v === '' ? null : /^[A-Z]{3}$/.test(String(v)) ? String(v) : undefined),
  start_date: date,
  end_date: date,
  auto_renew: v => (v ? 1 : 0),
  renewal_months: v => posInt(v, 120),
  notice_days: v => posInt(v, 730),
  owner_user_id: idOrNull,
  confidential: v => (v ? 1 : 0),
  case_id: idOrNull,
  notes: v => txt(v, 4000),
};
const LABELS = {
  title: 'عنوان العقد', contract_type: 'نوع العقد', client_id: 'الجهة', counterparty: 'الطرف التاني', value: 'القيمة',
  currency: 'العملة', start_date: 'تاريخ البداية', end_date: 'تاريخ النهاية', renewal_months: 'مدة التجديد',
  notice_days: 'مدة الإخطار', owner_user_id: 'المسؤول', case_id: 'القضية', notes: 'الملاحظات',
};

function readBody(b, partial) {
  const out = {};
  for (const [k, fn] of Object.entries(FIELDS)) {
    if (b[k] === undefined) continue;
    const v = fn(b[k]);
    if (v === undefined) return { error: `${LABELS[k] || k}: القيمة مش صحيحة` };
    out[k] = v;
  }
  if (!partial && !out.title) return { error: 'اكتب عنوان العقد' };
  if (partial && 'title' in out && !out.title) return { error: 'اكتب عنوان العقد' };
  return out;
}

async function refsCheck(env, officeId, access, authUser, f) {
  if (f.client_id) { const e = await refsError(env, officeId, { clientId: f.client_id }); if (e) return 'الجهة مش موجودة'; }
  if (f.case_id) {
    const e = await refsError(env, officeId, { caseId: f.case_id });
    if (e || !(await canAccessCase(env, access, authUser, f.case_id))) return 'القضية مش موجودة';
  }
  if (f.owner_user_id) {
    const u = await env.DB.prepare('SELECT id FROM users WHERE id = ? AND office_id = ?').bind(f.owner_user_id, officeId).first();
    if (!u) return 'المسؤول مش من فريق الحساب';
  }
  if (f.start_date && f.end_date && f.end_date < f.start_date) return 'تاريخ النهاية قبل تاريخ البداية';
  return null;
}

// ---------------- مستويات الاعتماد (اختيارية لكل شركة) ----------------
// office_settings.contract_approval_chain = [{ label, user_id }] — فاضي = اعتماد واحد من المالك أو الشريك (زي الأول)
export async function approvalChain(env, officeId) {
  try {
    const r = await env.DB.prepare('SELECT contract_approval_chain FROM office_settings WHERE office_id = ?').bind(officeId).first();
    const list = JSON.parse(r?.contract_approval_chain || '[]');
    return Array.isArray(list) ? list.filter(s => s && Number(s.user_id) > 0).slice(0, 3) : [];
  } catch { return []; }
}
// مين يقدر يعتمد الخطوة الحالية؟ صاحب الخطوة، أو مالك الحساب (بيعتمد بداله ويتسجل)
// تنبيه لصاحب الدور في الاعتماد (لو الشركة مفعّلة المستويات)
function notifyApprover(env, officeId, chain, step, k) {
  const s = chain[step];
  if (!s) return null;
  return createNotification(env, {
    officeId, userId: Number(s.user_id), type: 'contract_approval',
    title: `✅ عقد مستني اعتمادك — ${String(k.title).slice(0, 120)}`,
    body: `المستوى ${step + 1} من ${chain.length}: ${String(s.label || '').slice(0, 40)}`,
    link: '#contracts', icon: '✅', priority: 'high', referenceType: 'contract', referenceId: k.id,
  }).catch(() => null);
}
function canApproveStep(access, authUser, chain, step) {
  if (!chain.length) return canApproveContract(access);
  const s = chain[step];
  if (!s) return false;
  return Number(s.user_id) === authUser.user_id || access?.role === 'admin';
}

const event = (env, officeId, contractId, userId, action, from = null, to = null, note = null) =>
  env.DB.prepare(
    `INSERT INTO contract_events (office_id, contract_id, action, from_status, to_status, note, user_id) VALUES (?,?,?,?,?,?,?)`
  ).bind(officeId, contractId, action, from, to, note, userId).run();

// العقد لو المستخدم يقدر يشوفه (نفس شروط القايمة)
async function visibleRow(env, access, authUser, officeId, id) {
  const sc = contractScope(access, authUser, 'k');
  return env.DB.prepare(
    `SELECT k.* FROM contracts k WHERE k.id = ? AND k.office_id = ? AND k.deleted_at IS NULL${sc.sql}`
  ).bind(id, officeId, ...sc.binds).first();
}

// ---------------- القايمة (صفحات 50 50، والفلاتر على الفهرس) ----------------
async function list({ env, officeId, url, access, authUser }) {
  const no = companyOnly(env, access); if (no) return no;
  const q = url.searchParams;
  const today = await officeToday(env, officeId);
  const sc = contractScope(access, authUser, 'k');
  let where = ' WHERE k.office_id = ? AND k.deleted_at IS NULL';
  const binds = [officeId];
  const filter = q.get('filter') || '';
  if (filter === 'expiring') { where += ` AND k.status IN ('signed','active') AND k.end_date BETWEEN ? AND ?`; binds.push(today, addDaysISO(today, 90)); }
  else if (filter === 'notice') { where += ` AND k.status IN ('signed','active') AND k.notice_date BETWEEN ? AND ?`; binds.push(today, addDaysISO(today, 30)); }
  else if (filter === 'review') { where += ` AND k.status = 'review'`; }
  else if (filter === 'open') { where += ` AND k.status IN (${OPEN_STATUSES.map(() => '?').join(',')})`; binds.push(...OPEN_STATUSES); }
  else if (filter === 'closed') { where += ` AND k.status IN ('expired','terminated')`; }
  const status = q.get('status');
  if (status && CONTRACT_STATUS_IDS.includes(status)) { where += ' AND k.status = ?'; binds.push(status); }
  const type = q.get('type');
  if (type && CONTRACT_TYPE_IDS.includes(type)) { where += ' AND k.contract_type = ?'; binds.push(type); }
  const clientId = toInt(q.get('client_id'));
  if (clientId) { where += ' AND k.client_id = ?'; binds.push(clientId); }
  const caseId = toInt(q.get('case_id'));
  if (caseId) { where += ' AND k.case_id = ?'; binds.push(caseId); }
  const term = String(q.get('q') || '').trim().slice(0, 100);
  if (term) {
    where += ` AND (k.title LIKE ? OR k.counterparty LIKE ? OR cl.name LIKE ?)`;
    const like = `%${term.replace(/[%_]/g, '')}%`;
    binds.push(like, like, like);
  }
  where += sc.sql; binds.push(...sc.binds);
  const page = Math.max(1, Math.min(1000, toInt(q.get('page')) || 1));
  const order = filter === 'notice' ? 'k.notice_date ASC' : filter === 'expiring' ? 'k.end_date ASC' : 'COALESCE(k.updated_at, k.created_at) DESC, k.id DESC';
  const { results } = await env.DB.prepare(
    `SELECT k.id, k.title, k.contract_type, k.client_id, k.counterparty, k.value, k.currency, k.start_date, k.end_date,
            k.auto_renew, k.renewal_months, k.notice_days, k.notice_date, k.owner_user_id, k.status, k.confidential, k.case_id,
            k.created_at, k.updated_at, cl.name AS client_name, u.full_name AS owner_name, c.case_number
       FROM contracts k
       LEFT JOIN clients cl ON cl.id = k.client_id AND cl.office_id = k.office_id
       LEFT JOIN users u ON u.id = k.owner_user_id AND u.office_id = k.office_id
       LEFT JOIN cases c ON c.id = k.case_id AND c.office_id = k.office_id
     ${where} ORDER BY ${order} LIMIT ? OFFSET ?`
  ).bind(...binds, PAGE + 1, (page - 1) * PAGE).all();
  const items = results || [];
  const more = items.length > PAGE;
  return ok(env, { items: items.slice(0, PAGE), page, more, today });
}

// ---------------- أرقام الرئيسية وأعلى القايمة ----------------
async function summary({ env, officeId, access, authUser }) {
  const no = companyOnly(env, access); if (no) return no;
  const today = await officeToday(env, officeId);
  const sc = contractScope(access, authUser, 'k');
  const d30 = addDaysISO(today, 30), d90 = addDaysISO(today, 90);
  const r = await env.DB.prepare(
    `SELECT
       SUM(CASE WHEN k.status IN ('draft','review','approved','signed','active') THEN 1 ELSE 0 END) AS open,
       SUM(CASE WHEN k.status = 'active' THEN 1 ELSE 0 END) AS active,
       SUM(CASE WHEN k.status = 'review' THEN 1 ELSE 0 END) AS review,
       SUM(CASE WHEN k.status IN ('signed','active') AND k.end_date BETWEEN ? AND ? THEN 1 ELSE 0 END) AS expiring30,
       SUM(CASE WHEN k.status IN ('signed','active') AND k.end_date BETWEEN ? AND ? THEN 1 ELSE 0 END) AS expiring90,
       SUM(CASE WHEN k.status IN ('signed','active') AND k.notice_date BETWEEN ? AND ? THEN 1 ELSE 0 END) AS notice30
     FROM contracts k WHERE k.office_id = ? AND k.deleted_at IS NULL${sc.sql}`
  ).bind(today, d30, today, d90, today, d30, officeId, ...sc.binds).first();
  // أقرب 5 مواعيد (إخطار أو نهاية) للكارت
  const { results: soon } = await env.DB.prepare(
    `SELECT k.id, k.title, k.end_date, k.notice_date, k.status, cl.name AS client_name
       FROM contracts k LEFT JOIN clients cl ON cl.id = k.client_id AND cl.office_id = k.office_id
      WHERE k.office_id = ? AND k.deleted_at IS NULL AND k.status IN ('signed','active')
        AND (k.end_date BETWEEN ? AND ? OR k.notice_date BETWEEN ? AND ?)${sc.sql}
      ORDER BY MIN(COALESCE(k.notice_date, '9999-12-31'), COALESCE(k.end_date, '9999-12-31')) LIMIT 5`
  ).bind(officeId, today, d30, today, d30, ...sc.binds).all();
  const n = v => Number(v || 0);
  return ok(env, {
    today, open: n(r?.open), active: n(r?.active), review: n(r?.review),
    expiring30: n(r?.expiring30), expiring90: n(r?.expiring90), notice30: n(r?.notice30), soon: soon || [],
  });
}

// ---------------- ملف العقد ----------------
async function getOne({ env, officeId, params, access, authUser }) {
  const no = companyOnly(env, access); if (no) return no;
  const id = toInt(params[0]);
  const k = await visibleRow(env, access, authUser, officeId, id);
  if (!k) return fail(env, 'العقد مش موجود', 404);
  const extra = await env.DB.prepare(
    `SELECT (SELECT name FROM clients WHERE id = ?1 AND office_id = ?4) AS client_name,
            (SELECT full_name FROM users WHERE id = ?2 AND office_id = ?4) AS owner_name,
            (SELECT case_number FROM cases WHERE id = ?3 AND office_id = ?4) AS case_number`
  ).bind(k.client_id || 0, k.owner_user_id || 0, k.case_id || 0, officeId).first();
  const { results: versions } = await env.DB.prepare(
    `SELECT v.id, v.version_no, v.label, v.note, v.document_id, v.created_at, u.full_name AS by_name,
            d.file_name, d.file_size
       FROM contract_versions v
       LEFT JOIN users u ON u.id = v.created_by AND u.office_id = v.office_id
       LEFT JOIN documents d ON d.id = v.document_id AND d.office_id = v.office_id AND d.deleted_at IS NULL
      WHERE v.contract_id = ? AND v.office_id = ? ORDER BY v.version_no DESC`
  ).bind(id, officeId).all();
  const { results: events } = await env.DB.prepare(
    `SELECT e.id, e.action, e.from_status, e.to_status, e.note, e.created_at, u.full_name AS by_name
       FROM contract_events e LEFT JOIN users u ON u.id = e.user_id AND u.office_id = e.office_id
      WHERE e.contract_id = ? AND e.office_id = ? ORDER BY e.id DESC LIMIT 100`
  ).bind(id, officeId).all();
  const chain = await approvalChain(env, officeId);
  const step = Math.min(Number(k.approval_step || 0), chain.length);
  let names = {};
  if (chain.length) {
    const { results: us } = await env.DB.prepare(
      `SELECT id, full_name FROM users WHERE office_id = ? AND id IN (${chain.map(() => '?').join(',')})`
    ).bind(officeId, ...chain.map(s => Number(s.user_id))).all();
    names = Object.fromEntries((us || []).map(u => [u.id, u.full_name]));
  }
  return ok(env, {
    contract: { ...k, ...extra }, versions: versions || [], events: events || [],
    can_approve: k.status === 'review' ? canApproveStep(access, authUser, chain, step) : canApproveContract(access),
    approval: chain.length ? {
      step, total: chain.length,
      steps: chain.map((s, i) => ({ label: String(s.label || `المستوى ${i + 1}`), user_id: Number(s.user_id), user_name: names[Number(s.user_id)] || null, done: i < step })),
    } : null,
    today: await officeToday(env, officeId),
  });
}

async function create({ request, env, officeId, access, authUser }) {
  const no = companyOnly(env, access); if (no) return no;
  const b = await safeJson(request);
  if (!b) return fail(env, 'JSON غلط', 400);
  const f = readBody(b, false);
  if (f.error) return fail(env, f.error, 400);
  const e = await refsCheck(env, officeId, access, authUser, f);
  if (e) return fail(env, e, 400);
  // الحالة في الإضافة: مسودة أو مراجعة أو ساري (عقد قديم بندخّله السجل). معتمد/اتوقّع محتاجين المراحل
  let status = ['draft', 'review', 'active', 'signed'].includes(b.status) ? b.status : 'draft';
  const nd = noticeDate(f.end_date, f.notice_days, f.auto_renew);
  const r = await env.DB.prepare(
    `INSERT INTO contracts (office_id, title, contract_type, client_id, counterparty, value, currency, start_date, end_date,
       auto_renew, renewal_months, notice_days, notice_date, owner_user_id, status, confidential, case_id, notes, created_by)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
  ).bind(
    officeId, f.title, f.contract_type ?? null, f.client_id ?? null, f.counterparty ?? null, f.value ?? null, f.currency ?? null,
    f.start_date ?? null, f.end_date ?? null, f.auto_renew ?? 0, f.renewal_months ?? null, f.notice_days ?? null, nd,
    f.owner_user_id ?? authUser.user_id, status, f.confidential ?? 0, f.case_id ?? null, f.notes ?? null, authUser.user_id
  ).run();
  const id = r.meta.last_row_id;
  await event(env, officeId, id, authUser.user_id, 'create', null, status);
  await audit(env, { office_id: officeId, user_id: authUser.user_id, action: 'create', entity: 'contract', entity_id: id, request });
  return ok(env, { id, status, notice_date: nd }, 201);
}

async function update({ request, env, officeId, params, access, authUser }) {
  const no = companyOnly(env, access); if (no) return no;
  const id = toInt(params[0]);
  const k = await visibleRow(env, access, authUser, officeId, id);
  if (!k) return fail(env, 'العقد مش موجود', 404);
  const b = await safeJson(request);
  if (!b) return fail(env, 'JSON غلط', 400);
  const f = readBody(b, true);
  if (f.error) return fail(env, f.error, 400);
  const merged = { ...k, ...f };
  const e = await refsCheck(env, officeId, access, authUser, {
    client_id: f.client_id, case_id: f.case_id, owner_user_id: f.owner_user_id,
    start_date: merged.start_date, end_date: merged.end_date,
  });
  if (e) return fail(env, e, 400);
  // العقد السري: اللي بيعلّمه سري لازم يفضل شايفه (لو مش المسؤول ولا اللي ضافه → بيبقى المسؤول)
  if (f.confidential === 1 && !k.confidential && access.role !== 'admin'
      && Number(merged.owner_user_id) !== authUser.user_id && Number(k.created_by) !== authUser.user_id) {
    f.owner_user_id = authUser.user_id;
  }
  f.notice_date = noticeDate(merged.end_date, merged.notice_days, merged.auto_renew);
  const keys = Object.keys(f);
  await env.DB.prepare(
    `UPDATE contracts SET ${keys.map(x => `${x} = ?`).join(', ')}, updated_at = datetime('now') WHERE id = ? AND office_id = ?`
  ).bind(...keys.map(x => f[x]), id, officeId).run();
  const changed = keys.filter(x => x !== 'notice_date' && String(f[x] ?? '') !== String(k[x] ?? ''));
  if (changed.length) await event(env, officeId, id, authUser.user_id, 'update', null, null, changed.map(x => LABELS[x] || x).join('، ').slice(0, 300));
  await audit(env, { office_id: officeId, user_id: authUser.user_id, action: 'update', entity: 'contract', entity_id: id, request });
  return ok(env, { id, notice_date: f.notice_date });
}

async function remove({ request, env, officeId, params, access, authUser }) {
  const no = companyOnly(env, access); if (no) return no;
  const id = toInt(params[0]);
  const k = await visibleRow(env, access, authUser, officeId, id);
  if (!k) return fail(env, 'العقد مش موجود', 404);
  await env.DB.prepare(`UPDATE contracts SET deleted_at = datetime('now') WHERE id = ? AND office_id = ?`).bind(id, officeId).run();
  await audit(env, { office_id: officeId, user_id: authUser.user_id, action: 'delete', entity: 'contract', entity_id: id, request });
  return ok(env, { deleted: true });
}

async function changeStatus({ request, env, officeId, params, access, authUser }) {
  const no = companyOnly(env, access); if (no) return no;
  const id = toInt(params[0]);
  const k = await visibleRow(env, access, authUser, officeId, id);
  if (!k) return fail(env, 'العقد مش موجود', 404);
  const b = await safeJson(request);
  if (!b) return fail(env, 'JSON غلط', 400);
  const t = canTransition(k.status, b.to);
  if (!t) return fail(env, 'النقلة دي مش مسموحة من الحالة الحالية', 400);
  const note = txt(b.note, 1000) ?? null;
  if (t.approve) {
    const chain = await approvalChain(env, officeId);
    const step = Number(k.approval_step || 0);
    if (!canApproveStep(access, authUser, chain, step)) {
      const who = chain[step]?.label;
      return fail(env, who ? `الاعتماد ده لـ «${who}» أو مالك الحساب` : 'الاعتماد لمدير الإدارة القانونية أو الشريك بس', 403, { code: 'PERMISSION_DENIED' });
    }
    // لسه فيه مستويات: العقد بيفضل «مراجعة قانونية» والخطوة بتزيد (compare-and-set على الخطوة)
    if (chain.length && step + 1 < chain.length) {
      const r = await env.DB.prepare(
        `UPDATE contracts SET approval_step = ?, updated_at = datetime('now') WHERE id = ? AND office_id = ? AND status = 'review' AND approval_step = ?`
      ).bind(step + 1, id, officeId, step).run();
      if (!r.meta.changes) return fail(env, 'الحالة اتغيّرت من حد تاني — حدّث الصفحة', 409);
      const label = String(chain[step].label || `المستوى ${step + 1}`).slice(0, 60);
      await event(env, officeId, id, authUser.user_id, 'approve_step', 'review', 'review', `اعتماد ${step + 1} من ${chain.length} — ${label}${note ? ' · ' + note : ''}`.slice(0, 300));
      await audit(env, { office_id: officeId, user_id: authUser.user_id, action: 'update', entity: 'contract', entity_id: id, request, metadata: { approve_step: step + 1, of: chain.length } });
      await notifyApprover(env, officeId, chain, step + 1, k);
      return ok(env, { id, status: 'review', approval_step: step + 1 });
    }
  }
  // compare-and-set: لو حد غيّر الحالة في نفس اللحظة، التاني بيترفض
  // الرجوع للتعديل/المراجعة بيبدأ الاعتمادات من الأول
  const resetStep = ['draft', 'review'].includes(b.to) || t.approve ? (t.approve ? Number(k.approval_step || 0) + 1 : 0) : Number(k.approval_step || 0);
  const r = await env.DB.prepare(
    `UPDATE contracts SET status = ?, approval_step = ?, updated_at = datetime('now') WHERE id = ? AND office_id = ? AND status = ?`
  ).bind(b.to, resetStep, id, officeId, k.status).run();
  if (!r.meta.changes) return fail(env, 'الحالة اتغيّرت من حد تاني — حدّث الصفحة', 409);
  await event(env, officeId, id, authUser.user_id, 'status', k.status, b.to, note);
  await audit(env, { office_id: officeId, user_id: authUser.user_id, action: 'update', entity: 'contract', entity_id: id, request, metadata: { status: { from: k.status, to: b.to } } });
  if (b.to === 'review') { const chain = await approvalChain(env, officeId); if (chain.length) await notifyApprover(env, officeId, chain, 0, k); }
  return ok(env, { id, status: b.to });
}

// تجديد يدوي: النهاية الجديدة = القديمة + مدة التجديد (أو المدة اللي اتبعتت)، والعقد بيرجع ساري
async function renew({ request, env, officeId, params, access, authUser }) {
  const no = companyOnly(env, access); if (no) return no;
  const id = toInt(params[0]);
  const k = await visibleRow(env, access, authUser, officeId, id);
  if (!k) return fail(env, 'العقد مش موجود', 404);
  if (!['active', 'signed', 'expired'].includes(k.status)) return fail(env, 'التجديد للعقود السارية أو المنتهية بس', 400);
  if (!isISODate(k.end_date)) return fail(env, 'حط تاريخ نهاية العقد الأول', 400);
  const b = (await safeJson(request)) || {};
  const months = posInt(b.months, 120) || k.renewal_months || 12;
  const end = addMonthsISO(k.end_date, months);
  const nd = noticeDate(end, k.notice_days, k.auto_renew);
  await env.DB.prepare(
    `UPDATE contracts SET end_date = ?, notice_date = ?, status = 'active', updated_at = datetime('now') WHERE id = ? AND office_id = ?`
  ).bind(end, nd, id, officeId).run();
  await event(env, officeId, id, authUser.user_id, 'renew', k.status, 'active', `اتجدد ${months} شهر — النهاية الجديدة ${end}`);
  await audit(env, { office_id: officeId, user_id: authUser.user_id, action: 'update', entity: 'contract', entity_id: id, request, metadata: { renew: { from: k.end_date, to: end } } });
  return ok(env, { id, end_date: end, notice_date: nd, status: 'active' });
}

// نسخة جديدة من العقد (ملف مرفوع من «المستندات» أو ملاحظة بس)
async function addVersion({ request, env, officeId, params, access, authUser }) {
  const no = companyOnly(env, access); if (no) return no;
  const id = toInt(params[0]);
  const k = await visibleRow(env, access, authUser, officeId, id);
  if (!k) return fail(env, 'العقد مش موجود', 404);
  const b = await safeJson(request);
  if (!b) return fail(env, 'JSON غلط', 400);
  const label = txt(b.label, 200), note = txt(b.note, 2000);
  if (label === undefined || note === undefined) return fail(env, 'البيانات طويلة أوي', 400);
  const docId = toInt(b.document_id) || null;
  if (docId) {
    const d = await env.DB.prepare('SELECT id FROM documents WHERE id = ? AND office_id = ? AND deleted_at IS NULL').bind(docId, officeId).first();
    if (!d) return fail(env, 'الملف مش موجود', 400);
  }
  if (!label && !note && !docId) return fail(env, 'اكتب اسم النسخة أو ارفع ملفها', 400);
  const last = await env.DB.prepare('SELECT MAX(version_no) AS n FROM contract_versions WHERE contract_id = ? AND office_id = ?').bind(id, officeId).first();
  const no2 = Number(last?.n || 0) + 1;
  const r = await env.DB.prepare(
    `INSERT INTO contract_versions (office_id, contract_id, version_no, label, note, document_id, created_by) VALUES (?,?,?,?,?,?,?)`
  ).bind(officeId, id, no2, label, note, docId, authUser.user_id).run();
  await env.DB.prepare(`UPDATE contracts SET updated_at = datetime('now') WHERE id = ? AND office_id = ?`).bind(id, officeId).run();
  await event(env, officeId, id, authUser.user_id, 'version', null, null, `نسخة ${no2}${label ? ' — ' + label : ''}`.slice(0, 300));
  await audit(env, { office_id: officeId, user_id: authUser.user_id, action: 'create', entity: 'contract_version', entity_id: r.meta.last_row_id, request });
  return ok(env, { id: r.meta.last_row_id, version_no: no2 }, 201);
}

// ---------------- الاستيراد من إكسل ----------------
// الواجهة بتبعت السجلات بعد المعاينة (contract-import.js) على دفعات (200 في الطلب)، وكلهم بنفس رقم الدفعة.
// السيرفر بيعيد التحقق من كل صف، ويتخطى المكرر (نفس العنوان والطرف التاني وتاريخ النهاية)،
// ويربط الجهة بالاسم — ولو مش موجودة بيضيفها (لو create_entities وحد الباقة يسمح).
const IMPORT_STATUSES = ['draft', 'review', 'signed', 'active', 'expired', 'terminated'];
const chunk = (arr, n) => { const out = []; for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n)); return out; };

async function importContracts({ request, env, officeId, access, authUser }) {
  const no = companyOnly(env, access); if (no) return no;
  const b = await safeJson(request);
  if (!b || !Array.isArray(b.records)) return fail(env, 'مفيش صفوف', 400);
  if (!b.records.length) return fail(env, 'مفيش صفوف', 400);
  if (b.records.length > CONTRACT_IMPORT_CHUNK) return fail(env, `أقصى حاجة ${CONTRACT_IMPORT_CHUNK} صف في المرة`, 400);
  const batch = typeof b.batch === 'string' && /^imp_[a-z0-9]{6,40}$/.test(b.batch) ? b.batch : 'imp_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const skipped = []; const good = [];
  for (const raw of b.records) {
    const row = toInt(raw?.row) || null;
    if (!raw || typeof raw !== 'object') { skipped.push({ row, reason: 'صف مش مفهوم' }); continue; }
    const f = readBody({ ...raw, client_id: undefined, case_id: undefined, owner_user_id: undefined }, false);
    if (f.error) { skipped.push({ row, reason: f.error }); continue; }
    if (f.start_date && f.end_date && f.end_date < f.start_date) { skipped.push({ row, reason: 'تاريخ النهاية قبل البداية' }); continue; }
    const status = IMPORT_STATUSES.includes(raw.status) ? raw.status : 'active';
    const clientName = txt(raw.client_name, 200) || null;
    good.push({ row, f, status, clientName });
  }

  // المكرر في الحساب (بالعنوان) — استعلامات صغيرة (حد D1 = 100 قيمة في الاستعلام)
  const titles = [...new Set(good.map(g => g.f.title))];
  const existing = new Set();
  for (const part of chunk(titles, 90)) {
    const { results } = await env.DB.prepare(
      `SELECT title, counterparty, end_date FROM contracts WHERE office_id = ? AND deleted_at IS NULL AND title IN (${part.map(() => '?').join(',')})`
    ).bind(officeId, ...part).all();
    for (const r of results || []) existing.add(dupKey(r));
  }
  const fresh = [];
  for (const g of good) {
    if (existing.has(dupKey(g.f))) { skipped.push({ row: g.row, reason: 'العقد ده متسجل قبل كده' }); continue; }
    existing.add(dupKey(g.f));
    fresh.push(g);
  }

  // الجهات بالاسم
  const names = [...new Set(fresh.map(g => g.clientName).filter(Boolean))];
  const byName = new Map();
  for (const part of chunk(names, 90)) {
    const { results } = await env.DB.prepare(
      `SELECT id, name FROM clients WHERE office_id = ? AND deleted_at IS NULL AND name IN (${part.map(() => '?').join(',')})`
    ).bind(officeId, ...part).all();
    for (const r of results || []) if (!byName.has(r.name)) byName.set(r.name, r.id);
  }
  const missing = names.filter(n => !byName.has(n));
  let entitiesCreated = 0;
  if (missing.length && b.create_entities && can(access, 'clients.create')) {
    const cnt = await env.DB.prepare('SELECT COUNT(*) AS c FROM clients WHERE office_id = ? AND deleted_at IS NULL').bind(officeId).first();
    if (!(await checkLimit(env, officeId, 'max_clients', Number(cnt?.c || 0) + missing.length - 1))) {
      return fail(env, `الجهات الجديدة في الملف (${missing.length}) أكتر من المسموح في باقتك — ضيفها الأول أو اختار «من غير إضافة جهات»`, 403, { code: 'LIMIT_REACHED' });
    }
    for (const part of chunk(missing, 50)) {
      const res = await env.DB.batch(part.map(n => env.DB.prepare(
        `INSERT INTO clients (office_id, name) VALUES (?, ?)`
      ).bind(officeId, n)));
      part.forEach((n, i) => byName.set(n, res[i].meta.last_row_id));
      entitiesCreated += part.length;
    }
  }

  // الإدخال على دفعات (batch = عملية واحدة لكل 50 صف)
  let created = 0;
  for (const part of chunk(fresh, 50)) {
    const stmts = part.map(({ f, status, clientName }) => env.DB.prepare(
      `INSERT INTO contracts (office_id, title, contract_type, client_id, counterparty, value, currency, start_date, end_date,
         auto_renew, renewal_months, notice_days, notice_date, owner_user_id, status, confidential, notes, created_by, import_batch)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,0,?,?,?)`
    ).bind(
      officeId, f.title, f.contract_type ?? null, (clientName && byName.get(clientName)) || null, f.counterparty ?? null,
      f.value ?? null, f.currency ?? null, f.start_date ?? null, f.end_date ?? null, f.auto_renew ?? 0,
      f.renewal_months ?? null, f.notice_days ?? null, noticeDate(f.end_date, f.notice_days, f.auto_renew),
      authUser.user_id, status, f.notes ?? null, authUser.user_id, batch
    ));
    await env.DB.batch(stmts);
    created += part.length;
  }
  if (created) {
    await env.DB.prepare(
      `INSERT INTO contract_events (office_id, contract_id, action, to_status, note, user_id)
       SELECT office_id, id, 'import', status, ?, ? FROM contracts WHERE office_id = ? AND import_batch = ? AND id NOT IN (SELECT contract_id FROM contract_events WHERE action = 'import' AND office_id = ?)`
    ).bind(`استيراد من إكسل (${batch})`, authUser.user_id, officeId, batch, officeId).run();
  }
  await audit(env, { office_id: officeId, user_id: authUser.user_id, action: 'import', entity: 'contract', request, metadata: { batch, created, skipped: skipped.length, entities: entitiesCreated } });
  skipped.sort((a, b2) => (a.row || 0) - (b2.row || 0));
  return ok(env, { batch, created, skipped, entities_created: entitiesCreated, unmatched_entities: b.create_entities ? [] : missing });
}

async function listImports({ env, officeId, access }) {
  const no = companyOnly(env, access); if (no) return no;
  const { results } = await env.DB.prepare(
    `SELECT import_batch AS batch, COUNT(*) AS n, MIN(created_at) AS created_at FROM contracts
      WHERE office_id = ? AND import_batch IS NOT NULL AND deleted_at IS NULL
      GROUP BY import_batch ORDER BY MIN(id) DESC LIMIT 10`
  ).bind(officeId).all();
  return ok(env, results || []);
}

// التراجع عن دفعة: العقود بتتشال (حذف ناعم) — حتى لو اتعدّلت بعد الاستيراد. الجهات اللي اتضافت بتفضل.
async function undoImport({ request, env, officeId, params, access, authUser }) {
  const no = companyOnly(env, access); if (no) return no;
  const batch = params[0];
  const r = await env.DB.prepare(
    `UPDATE contracts SET deleted_at = datetime('now') WHERE office_id = ? AND import_batch = ? AND deleted_at IS NULL`
  ).bind(officeId, batch).run();
  if (!r.meta.changes) return fail(env, 'الدفعة دي مش موجودة أو اتشالت قبل كده', 404);
  await audit(env, { office_id: officeId, user_id: authUser.user_id, action: 'delete', entity: 'contract_import', request, metadata: { batch, removed: r.meta.changes } });
  return ok(env, { removed: r.meta.changes });
}

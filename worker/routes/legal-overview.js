// worker/routes/legal-overview.js
// تقرير الإدارة القانونية (حسابات الشركات بس): المخاطر والمخصصات، المحامين الخارجيين، توزيع الشغل، الطلبات، العقود.
// كله تجميعات صغيرة بفهارس office_id — مفيش أي تغيير لحسابات المكاتب (404).
import { ok, fail } from '../lib/response.js';
import { can, caseScope, contractScope } from '../lib/permissions.js';
import { officeToday } from '../lib/today.js';
import { OPEN_REQUEST, daysBetween } from '../../web/js/legal-requests.js';

export const routes = [
  { method: 'GET', path: '/api/legal-overview', handler: overview },
];

// صفة الموكل اللي معناها إن القضية «على الشركة»
export const DEFENSE_ROLES = ['مدعى عليه', 'متهم', 'مستأنف ضده', 'مطعون ضده', 'معترض ضده'];
const CLOSED_CASE = ['مؤرشفة', 'منتهية', 'مغلقة'];
const OPEN_CONTRACT = ['draft', 'review', 'approved', 'signed', 'active'];
const r2 = n => Math.round((Number(n) || 0) * 100) / 100;
const qs = a => a.map(() => '?').join(',');

export function canSeeOverview(access) {
  if (access?.orgType !== 'company' || access.role === 'requester') return false;
  if (access.role === 'admin' || access.role === 'partner') return true;
  return access.scope !== 'assigned' && can(access, 'cases.view') && can(access, 'reports.view');
}

function addDaysISO(iso, n) {
  const d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

async function overview({ env, officeId, access, authUser }) {
  if (access?.orgType !== 'company') return fail(env, 'not found', 404);
  if (!canSeeOverview(access)) return fail(env, 'مش عندك صلاحية للتقرير ده', 403, { code: 'PERMISSION_DENIED' });
  const today = await officeToday(env, officeId);
  const admin = access.role === 'admin';
  const sc = caseScope(access, authUser, 'c.id');
  const DB = env.DB;

  // ---------- 1) المخاطر ----------
  const { results: riskRows } = await DB.prepare(
    `SELECT COALESCE(c.risk_level, 'none') AS risk,
            CASE WHEN c.client_role IN (${qs(DEFENSE_ROLES)}) THEN 'against' ELSE 'by' END AS side,
            COUNT(*) AS n, COALESCE(SUM(c.claim_amount), 0) AS claim, COALESCE(SUM(c.provision), 0) AS provision
       FROM cases c
      WHERE c.office_id = ? AND c.deleted_at IS NULL AND COALESCE(c.status, '') NOT IN (${qs(CLOSED_CASE)})${sc.sql}
      GROUP BY 1, 2`
  ).bind(...DEFENSE_ROLES, officeId, ...CLOSED_CASE, ...sc.binds).all();
  const blank = () => ({ n: 0, claim: 0, provision: 0 });
  const risk = { against: {}, by: {}, total: blank() };
  for (const side of ['against', 'by']) for (const k of ['high', 'medium', 'low', 'none']) risk[side][k] = blank();
  for (const r of riskRows || []) {
    const o = risk[r.side][r.risk] || (risk[r.side][r.risk] = blank());
    o.n += r.n; o.claim = r2(o.claim + r.claim); o.provision = r2(o.provision + r.provision);
    risk.total.n += r.n; risk.total.claim = r2(risk.total.claim + r.claim); risk.total.provision = r2(risk.total.provision + r.provision);
  }
  const { results: topRisk } = await DB.prepare(
    `SELECT c.id, c.case_number, c.court, c.opponent_name, c.client_role, c.claim_amount, c.provision, c.risk_level,
            cl.name AS client_name
       FROM cases c LEFT JOIN clients cl ON cl.id = c.client_id AND cl.office_id = c.office_id
      WHERE c.office_id = ? AND c.deleted_at IS NULL AND COALESCE(c.status, '') NOT IN (${qs(CLOSED_CASE)})
        AND c.risk_level IN ('high', 'medium')${sc.sql}
      ORDER BY (c.risk_level = 'high') DESC, COALESCE(c.claim_amount, 0) DESC
      LIMIT 15`
  ).bind(officeId, ...CLOSED_CASE, ...sc.binds).all();

  // ---------- 2) المحامين الخارجيين ----------
  const spentSql = `(SELECT COALESCE(SUM(e.total_amount), 0) FROM expenses e JOIN cases c ON c.id = e.case_id
              WHERE e.office_id = o.office_id AND c.office_id = o.office_id AND c.outside_counsel_id = o.id AND c.deleted_at IS NULL${sc.sql})
            + (SELECT COALESCE(SUM(se.amount), 0) FROM session_expenses se JOIN sessions s ON s.id = se.session_id JOIN cases c ON c.id = s.case_id
              WHERE c.office_id = o.office_id AND c.outside_counsel_id = o.id AND c.deleted_at IS NULL${sc.sql})
            + (SELECT COALESCE(SUM(te.amount), 0) FROM task_expenses te JOIN tasks t ON t.id = te.task_id JOIN cases c ON c.id = t.case_id
              WHERE te.office_id = o.office_id AND c.office_id = o.office_id AND c.outside_counsel_id = o.id AND c.deleted_at IS NULL${sc.sql})`;
  const { results: counsel } = await DB.prepare(
    `SELECT o.id, o.name,
            (SELECT COUNT(*) FROM cases c WHERE c.office_id = o.office_id AND c.outside_counsel_id = o.id AND c.deleted_at IS NULL
               AND COALESCE(c.status, '') NOT IN (${qs(CLOSED_CASE)})${sc.sql}) AS open_cases,
            (SELECT COALESCE(SUM(c.outside_budget), 0) FROM cases c WHERE c.office_id = o.office_id AND c.outside_counsel_id = o.id AND c.deleted_at IS NULL${sc.sql}) AS budget,
            ${spentSql} AS spent
       FROM outside_counsel o
      WHERE o.office_id = ? AND o.active = 1
      ORDER BY o.name
      LIMIT 100`
  ).bind(...CLOSED_CASE, ...sc.binds, ...sc.binds, ...sc.binds, ...sc.binds, ...sc.binds, officeId).all();
  const outside = (counsel || []).map(o => ({ ...o, budget: r2(o.budget), spent: r2(o.spent),
    used_pct: o.budget > 0 ? Math.round((o.spent / o.budget) * 100) : null }));

  // ---------- 3) العقود ----------
  const ks = contractScope(access, authUser, 'k');
  const in90 = addDaysISO(today, 90);
  const kAgg = await DB.prepare(
    `SELECT SUM(CASE WHEN k.status IN ('signed','active') THEN 1 ELSE 0 END) AS active,
            COALESCE(SUM(CASE WHEN k.status IN ('signed','active') THEN k.value END), 0) AS active_value,
            SUM(CASE WHEN k.status IN ('draft','review','approved') THEN 1 ELSE 0 END) AS in_progress,
            SUM(CASE WHEN k.status IN ('signed','active') AND k.end_date BETWEEN ? AND ? THEN 1 ELSE 0 END) AS expiring_90,
            SUM(CASE WHEN k.status IN ('signed','active') AND k.notice_date BETWEEN ? AND ? THEN 1 ELSE 0 END) AS notice_30
       FROM contracts k
      WHERE k.office_id = ? AND k.deleted_at IS NULL${ks.sql}`
  ).bind(today, in90, today, addDaysISO(today, 30), officeId, ...ks.binds).first();
  const { results: expiring } = await DB.prepare(
    `SELECT k.id, k.title, k.counterparty, k.end_date, k.notice_date, k.value, k.auto_renew
       FROM contracts k
      WHERE k.office_id = ? AND k.deleted_at IS NULL AND k.status IN ('signed','active') AND k.end_date BETWEEN ? AND ?${ks.sql}
      ORDER BY k.end_date LIMIT 10`
  ).bind(officeId, today, in90, ...ks.binds).all();

  // ---------- 4) الطلبات (آخر 90 يوم) ----------
  const from = addDaysISO(today, -90);
  const rqScope = admin ? { sql: '', binds: [] }
    : { sql: ' AND (q.confidential = 0 OR q.assigned_to = ? OR q.created_by = ?)', binds: [authUser.user_id, authUser.user_id] };
  const { results: rq } = await DB.prepare(
    `SELECT q.status, q.due_date, date(q.created_at) AS d, date(q.closed_at) AS closed, date(q.first_response_at) AS responded
       FROM legal_requests q
      WHERE q.office_id = ? AND q.deleted_at IS NULL AND (date(q.created_at) >= ? OR q.status IN (${qs(OPEN_REQUEST)}))${rqScope.sql}
      LIMIT 5000`
  ).bind(officeId, from, ...OPEN_REQUEST, ...rqScope.binds).all();
  const requests = { total: 0, open: 0, overdue: 0, closed: 0, on_time: 0, resp_n: 0, resp_days: 0 };
  for (const r of rq || []) {
    requests.total++;
    if (OPEN_REQUEST.includes(r.status)) { requests.open++; if (r.due_date && r.due_date < today) requests.overdue++; }
    if (r.closed) { requests.closed++; if (!r.due_date || r.closed <= r.due_date) requests.on_time++; }
    if (r.responded) { requests.resp_n++; requests.resp_days += Math.max(0, daysBetween(r.d, r.responded)); }
  }
  const reqOut = {
    total: requests.total, open: requests.open, overdue: requests.overdue, closed: requests.closed,
    on_time_pct: requests.closed ? Math.round((requests.on_time / requests.closed) * 100) : null,
    avg_first_response_days: requests.resp_n ? Math.round((requests.resp_days / requests.resp_n) * 10) / 10 : null,
  };

  // ---------- 5) توزيع الشغل ----------
  const { results: work } = await DB.prepare(
    `SELECT u.id, u.full_name, u.role,
            (SELECT COUNT(*) FROM case_members m JOIN cases c ON c.id = m.case_id
              WHERE m.office_id = u.office_id AND m.user_id = u.id AND c.office_id = u.office_id AND c.deleted_at IS NULL
                AND COALESCE(c.status, '') NOT IN (${qs(CLOSED_CASE)})${sc.sql}) AS cases,
            (SELECT COUNT(*) FROM contracts k WHERE k.office_id = u.office_id AND k.owner_user_id = u.id AND k.deleted_at IS NULL
                AND k.status IN (${qs(OPEN_CONTRACT)})${ks.sql}) AS contracts,
            (SELECT COUNT(*) FROM legal_requests q WHERE q.office_id = u.office_id AND q.assigned_to = u.id AND q.deleted_at IS NULL
                AND q.status IN (${qs(OPEN_REQUEST)})${rqScope.sql}) AS requests,
            (SELECT COUNT(*) FROM legal_requests q WHERE q.office_id = u.office_id AND q.assigned_to = u.id AND q.deleted_at IS NULL
                AND q.status IN (${qs(OPEN_REQUEST)}) AND q.due_date < ?${rqScope.sql}) AS overdue
       FROM users u
      WHERE u.office_id = ? AND u.active = 1 AND u.role != 'requester'
      ORDER BY u.full_name
      LIMIT 200`
  ).bind(...CLOSED_CASE, ...sc.binds, ...OPEN_CONTRACT, ...ks.binds, ...OPEN_REQUEST, ...rqScope.binds,
    ...OPEN_REQUEST, today, ...rqScope.binds, officeId).all();
  const unassigned = await DB.prepare(
    `SELECT COUNT(*) AS n FROM legal_requests q WHERE q.office_id = ? AND q.deleted_at IS NULL AND q.assigned_to IS NULL
        AND q.status IN (${qs(OPEN_REQUEST)})${rqScope.sql}`
  ).bind(officeId, ...OPEN_REQUEST, ...rqScope.binds).first();

  return ok(env, {
    today,
    risk, top_risk: topRisk || [],
    outside,
    contracts: {
      active: kAgg?.active || 0, active_value: r2(kAgg?.active_value), in_progress: kAgg?.in_progress || 0,
      expiring_90: kAgg?.expiring_90 || 0, notice_30: kAgg?.notice_30 || 0, expiring: expiring || [],
    },
    requests: { ...reqOut, unassigned: unassigned?.n || 0, from },
    workload: work || [],
  });
}

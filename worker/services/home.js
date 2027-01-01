// worker/services/home.js
// الصفحة الرئيسية الجديدة: كل اللي المحامي محتاجه في طلب واحد خفيف (بدل 6 طلبات).
// الأعداد بتتحسب بفهارس موجودة، وكل قايمة ليها حد أقصى، وكل جزء بيرجع بس لو المستخدم عنده صلاحيته.
// /api/dashboard القديم زي ما هو.
import { officeToday, addDays } from '../lib/today.js';
import { caseScope, can, confidentialScope } from '../lib/permissions.js';
import { checkFeature } from '../middleware/feature-gate.js';
import { cashNet } from './client-statement.js';

export const STALE_DAYS = 30;        // نفس case-stages.js
export const APPEAL_SOON_DAYS = 14;  // نفس case-stages.js
export const POA_SOON_DAYS = 30;
export const UNDECIDED_DAYS = 14;    // جلسات فاتت من غير قرار: آخر أسبوعين بس
const URGENT_DAYS = 30;

const n = v => Number(v) || 0;

export async function homeSummary(env, officeId, { access, authUser }) {
  // اليوم والباقة مع بعض (كانوا بيستنوا بعض)
  const wantFees = can(access, 'fees.view');
  const [today, feeFeature] = await Promise.all([
    officeToday(env, officeId),
    wantFees ? checkFeature(env, officeId, 'finance').catch(() => false) : false,
  ]);
  const tomorrow = addDays(today, 1);
  const week = addDays(today, 7);
  const sc = caseScope(access, authUser, 'c.id');
  const assigned = access?.scope === 'assigned';
  const seeAgenda = can(access, 'agenda.view');
  const seeCases = can(access, 'cases.view');
  const seeClients = can(access, 'clients.view');
  const seeTasks = can(access, 'tasks.view');
  const seeFees = wantFees && feeFeature;

  const q = [];      // [key, statement, kind]
  const add = (key, sql, binds, kind = 'first') => q.push([key, env.DB.prepare(sql).bind(...binds), kind]);

  if (seeAgenda) {
    add('sessions_today',
      `SELECT s.id, s.session_date, s.session_time, s.case_id, s.decision_type, c.case_number, c.court,
              cl.name AS client_name, cl.phone AS client_phone
         FROM sessions s JOIN cases c ON c.id = s.case_id LEFT JOIN clients cl ON cl.id = c.client_id
        WHERE c.office_id = ? AND s.session_date = ? AND c.deleted_at IS NULL${sc.sql}
        ORDER BY s.session_time IS NULL, s.session_time, s.id LIMIT 30`,
      [officeId, today, ...sc.binds], 'all');
    add('agenda',
      `SELECT COALESCE(SUM(CASE WHEN s.session_date = ? THEN 1 ELSE 0 END), 0) AS tomorrow, COUNT(*) AS week
         FROM sessions s JOIN cases c ON c.id = s.case_id
        WHERE c.office_id = ? AND c.deleted_at IS NULL AND s.session_date BETWEEN ? AND ?${sc.sql}`,
      [tomorrow, officeId, today, week, ...sc.binds]);
    // فاتت ومحدش سجّل قرارها، ومفيش جلسة بعدها في نفس القضية (اللي اتسجلت الجلسة الجاية بتاعتها يدوي مش بتتعد)
    add('undecided',
      `SELECT COUNT(*) AS n, MAX(s.session_date) AS last
         FROM sessions s JOIN cases c ON c.id = s.case_id
        WHERE c.office_id = ? AND c.deleted_at IS NULL AND c.status != 'مؤرشفة'
          AND s.session_date BETWEEN ? AND ? AND s.decision_type IS NULL
          AND NOT EXISTS (SELECT 1 FROM sessions s2 WHERE s2.case_id = s.case_id AND s2.session_date > s.session_date)${sc.sql}`,
      [officeId, addDays(today, -UNDECIDED_DAYS), addDays(today, -1), ...sc.binds]);
  }

  if (seeCases) {
    // الراكدة: مفيش جلسة جاية وآخر جلسة أقدم من 30 يوم = مفيش ولا جلسة من 30 يوم لحد بعدين (نفس فلتر «راكدة»)
    add('cases',
      `SELECT COUNT(*) AS active,
              COALESCE(SUM(CASE WHEN COALESCE(c.stage, '') NOT IN ('closed', 'execution')
                AND NOT EXISTS (SELECT 1 FROM sessions s WHERE s.case_id = c.id AND s.session_date >= ?) THEN 1 ELSE 0 END), 0) AS stale,
              COALESCE(SUM(CASE WHEN (SELECT MIN(j.deadline) FROM judgments j WHERE j.case_id = c.id AND j.status = 'open' AND j.deleted_at IS NULL)
                BETWEEN ? AND ? THEN 1 ELSE 0 END), 0) AS appeal
         FROM cases c WHERE c.office_id = ? AND c.deleted_at IS NULL AND c.status != 'مؤرشفة'${sc.sql}`,
      [addDays(today, -STALE_DAYS), today, addDays(today, APPEAL_SOON_DAYS), officeId, ...sc.binds]);
    add('judgments',
      `SELECT j.id, j.case_id, j.deadline, j.appeal_type, c.case_number
         FROM judgments j JOIN cases c ON c.id = j.case_id
        WHERE j.office_id = ? AND j.status = 'open' AND j.deleted_at IS NULL AND j.deadline BETWEEN ? AND ?
          AND c.deleted_at IS NULL${sc.sql}
        ORDER BY j.deadline LIMIT 3`,
      [officeId, today, addDays(today, URGENT_DAYS), ...sc.binds], 'all');
    const limConf = confidentialScope(access, authUser, 'l.case_id'); // وضع الشركة: القضايا السرية
    add('limitations',
      `SELECT l.id, l.case_id, l.deadline, l.title
         FROM limitations l LEFT JOIN cases c ON c.id = l.case_id
        WHERE l.office_id = ? AND l.status = 'open' AND l.deleted_at IS NULL AND l.deadline BETWEEN ? AND ?
          ${assigned ? sc.sql : limConf.sql}
        ORDER BY l.deadline LIMIT 3`,
      [officeId, today, addDays(today, URGENT_DAYS), ...(assigned ? sc.binds : limConf.binds)], 'all');
  }

  if (seeClients) {
    const mine = assigned ? ` AND p.client_id IN (SELECT c.client_id FROM cases c WHERE c.office_id = ? AND c.deleted_at IS NULL${sc.sql})` : '';
    const mineB = assigned ? [officeId, ...sc.binds] : [];
    add('poa_soon',
      `SELECT p.id, p.client_id, p.expiry_date, p.poa_number, cl.name AS client_name
         FROM poas p LEFT JOIN clients cl ON cl.id = p.client_id
        WHERE p.office_id = ? AND p.deleted_at IS NULL AND p.revoked_at IS NULL AND p.expiry_date BETWEEN ? AND ?${mine}
        ORDER BY p.expiry_date LIMIT 50`,
      [officeId, today, addDays(today, POA_SOON_DAYS), ...mineB], 'all');
    if (seeCases) {
      // نفس /api/poas/uncovered: الموكل عنده توكيل بس مفيش واحد ساري يغطي القضية
      add('uncovered',
        `SELECT COUNT(*) AS n FROM (SELECT c.id FROM cases c
            JOIN clients cl ON cl.id = c.client_id AND cl.office_id = c.office_id
           WHERE c.office_id = ?1 AND c.deleted_at IS NULL AND c.status != 'مؤرشفة'${assigned ? ' AND c.id IN (SELECT case_id FROM case_members WHERE user_id = ?3 AND office_id = ?1)' : ''}
             AND EXISTS (SELECT 1 FROM poas p WHERE p.office_id = ?1 AND p.client_id = c.client_id AND p.deleted_at IS NULL)
             AND NOT EXISTS (SELECT 1 FROM poas p WHERE p.office_id = ?1 AND p.client_id = c.client_id AND p.deleted_at IS NULL
                   AND p.revoked_at IS NULL AND (p.expiry_date IS NULL OR p.expiry_date >= ?2)
                   AND (p.poa_type IN ('cases', 'general') OR EXISTS (SELECT 1 FROM poa_cases pc WHERE pc.poa_id = p.id AND pc.case_id = c.id)))
           LIMIT 100)`,
        [officeId, today, ...(assigned ? [authUser.user_id] : [])]);
    }
  }

  if (seeTasks) {
    const taskConf = assigned ? { sql: '', binds: [] } : confidentialScope(access, authUser, 't.case_id');
    const taskSql = (assigned ? ' AND (t.case_id IS NULL OR t.case_id IN (SELECT case_id FROM case_members WHERE user_id = ?))' : '') + taskConf.sql;
    add('tasks',
      `SELECT COUNT(*) AS open, COALESCE(SUM(CASE WHEN t.due_date < ? THEN 1 ELSE 0 END), 0) AS late
         FROM tasks t WHERE t.office_id = ? AND t.status NOT IN ('منجزة', 'ملغية')${taskSql}`,
      [today, officeId, ...(assigned ? [authUser.user_id] : []), ...taskConf.binds]);
  }

  if (seeFees) {
    add('fees',
      `SELECT COALESCE(SUM(CASE WHEN due_date < ? THEN 1 ELSE 0 END), 0) AS late_n,
              COALESCE(SUM(CASE WHEN due_date < ? THEN MAX(0, amount_due - amount_paid) ELSE 0 END), 0) AS late_amount,
              COALESCE(SUM(MAX(0, amount_due - amount_paid)), 0) AS unpaid
         FROM fees WHERE office_id = ? AND status != 'مدفوع بالكامل'`,
      [today, today, officeId]);
  }

  const [rows, cash] = await Promise.all([
    q.length ? env.DB.batch(q.map(x => x[1])) : [],
    seeFees ? cashNet(env, officeId, today.slice(0, 8) + '01', today).catch(() => null) : null,
  ]);
  const r = {};
  q.forEach(([key, , kind], i) => { const res = rows[i]?.results || []; r[key] = kind === 'all' ? res : (res[0] || {}); });

  const out = { today, tomorrow, can: { agenda: seeAgenda, cases: seeCases, clients: seeClients, tasks: seeTasks, fees: seeFees } };
  if (seeAgenda) {
    out.sessions_today = r.sessions_today;
    out.tomorrow_sessions = n(r.agenda.tomorrow);
    out.week_sessions = n(r.agenda.week);
    out.undecided = { n: n(r.undecided.n), last: r.undecided.last || null };
  }
  if (seeCases) {
    out.active_cases = n(r.cases.active);
    out.stale_cases = n(r.cases.stale);
    out.appeal_soon = n(r.cases.appeal);
  }
  if (seeClients) out.poa_soon = (r.poa_soon || []).length;
  if (seeClients && seeCases) out.uncovered = n(r.uncovered?.n);
  if (seeTasks) { out.open_tasks = n(r.tasks.open); out.late_tasks = n(r.tasks.late); }
  if (seeFees) {
    out.late_fees = { n: n(r.fees.late_n), amount: n(r.fees.late_amount) };
    out.unpaid_fees = n(r.fees.unpaid);
    out.net_month = cash && cash.net != null ? n(cash.net) : null;
  }

  // أقرب 3 مواعيد عاجلة (طعن / تقادم / توكيل بيخلص) خلال 30 يوم
  const urgent = [
    ...(r.judgments || []).map(j => ({ kind: 'appeal', date: j.deadline, case_id: j.case_id, label: j.case_number || `قضية #${j.case_id}`, sub: j.appeal_type })),
    ...(r.limitations || []).map(l => ({ kind: 'limitation', date: l.deadline, case_id: l.case_id, label: l.title })),
    ...(r.poa_soon || []).slice(0, 3).map(p => ({ kind: 'poa', date: p.expiry_date, client_id: p.client_id, label: p.client_name || '', sub: p.poa_number })),
  ].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0)).slice(0, 3);
  out.urgent = urgent;
  return out;
}

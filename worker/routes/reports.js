import { ok, fail } from '../lib/response.js';
import { dashboard, monthlyTrend, getPeriodRange } from '../services/dashboard.js';
import { caseScope, can } from '../lib/permissions.js';
import { cashSummary } from '../services/client-statement.js';
import { officeToday, addDays } from '../lib/today.js';
import { homeSummary } from '../services/home.js';

export const routes = [
  { method: 'GET', path: '/api/reports/monthly',        handler: monthly, adminOnly: true },
  { method: 'GET', path: '/api/reports/monthly-trend',  handler: trend, adminOnly: true },
  { method: 'GET', path: '/api/agenda',                 handler: agenda },
  { method: 'GET', path: '/api/dashboard',              handler: dash },
  { method: 'GET', path: '/api/home',                   handler: home },
  { method: 'GET', path: '/api/audit-log',              handler: auditLog, adminOnly: true },
];

async function monthly({ env, officeId, url }) {
  const month = url.searchParams.get('month');
  if (!month || !/^\d{4}-\d{2}$/.test(month)) {
    return fail(env, 'month مطلوب (YYYY-MM)', 400);
  }

  // نفس تعريف «فلوس المكتب»: المتحصّل = الدفعات اللي دخلت فعلاً بتاريخ الدفعة،
  // والمصاريف = مصاريف المكتب العامة + الجلسات + المهام (cashSummary)، والمرتبات = المسير اللي اتصرف فعلاً.
  const from = `${month}-01`;
  const to = `${month}-31`;
  const cs = await cashSummary(env, officeId, from, to);
  const due = await env.DB.prepare(
    `SELECT COALESCE(SUM(amount_due),0) as due FROM fees WHERE office_id = ? AND substr(due_date,1,7) = ?`
  ).bind(officeId, month).first();
  const pay = await env.DB.prepare(
    `SELECT COALESCE(SUM(e.total_amount),0) as total FROM expenses e JOIN accounts a ON a.id = e.account_id
     WHERE e.office_id = ? AND a.code = '5101' AND e.approval_status = 'approved' AND e.expense_date BETWEEN ? AND ?`
  ).bind(officeId, from, to).first().catch(() => ({ total: 0 }));

  const r2 = n => Math.round((Number(n) || 0) * 100) / 100;
  const sal = r2(pay?.total);
  const allSpent = r2(cs.spent_office + cs.spent_for_clients);
  return ok(env, {
    month,
    fees_due: r2(due?.due),
    fees_paid: r2(cs.collected),
    salaries: sal,
    expenses: r2(allSpent - sal),
    net: r2(cs.collected - allSpent),
  });
}

async function trend({ env, officeId, url }) {
  const months = Math.min(Math.max(parseInt(url.searchParams.get('months') || '12', 10), 1), 24);
  const data = await monthlyTrend(env, officeId, months);
  return ok(env, data);
}

async function agenda({ env, officeId, url, access, authUser }) {
  const sc = caseScope(access, authUser, 'c.id');
  const days = Math.min(Math.max(parseInt(url.searchParams.get('days') || '7', 10), 1), 60);
  const today = await officeToday(env, officeId);
  const end = addDays(today, days);

  const { results } = await env.DB.prepare(
    `SELECT s.id, s.session_date, s.case_id, c.case_number, c.court, cl.name as client_name, cl.phone as client_phone
     FROM sessions s
     JOIN cases c ON c.id = s.case_id
     LEFT JOIN clients cl ON cl.id = c.client_id
     WHERE c.office_id = ? AND c.deleted_at IS NULL
       AND s.session_date BETWEEN ? AND ?${sc.sql}
     ORDER BY s.session_date`
  ).bind(officeId, today, end, ...sc.binds).all();
  return ok(env, results);
}

// الرئيسية الجديدة: طلب واحد بكل الأعداد (كل جزء حسب صلاحية المستخدم)
async function home({ env, officeId, access, authUser }) {
  return ok(env, await homeSummary(env, officeId, { access, authUser }));
}

async function dash({ env, officeId, url, access, authUser }) {
  const period = url.searchParams.get('period') || 'month';
  const range = getPeriodRange(period);
  const data = await dashboard(env, officeId, { ...range, scope: caseScope(access, authUser, 'c.id'), assignedUser: access?.scope === 'assigned' ? authUser.user_id : null });
  // اللي مش معاه صلاحية الأتعاب ميشوفش الأرقام المالية في لوحة التحكم
  if (!can(access, 'fees.view')) {
    data.overdue_fees = [];
    data.financial_summary = null;
  }
  return ok(env, data);
}
// ============================================================
// سجل الحركات (لصاحب المكتب): مين عمل إيه ومتى — قراءة بس من audit_log
// ============================================================
const ENTITY_AR = {
  payment: 'دفعة', fee: 'أتعاب', invoice: 'فاتورة', expense: 'مصروف', session_expense: 'مصروف جلسة', task_expense: 'مصروف مهمة',
  trust: 'أمانة', client_refund: 'رد رصيد للموكل', payroll: 'مرتبات', period_lock: 'قفل الفترة', client: 'موكل', case: 'قضية',
  session: 'جلسة', task: 'مهمة', journal: 'قيد', user: 'مستخدم', team: 'فريق', settings: 'إعدادات',
  poa: 'توكيل', execution: 'ملف تنفيذ', service_paper: 'ورقة محضرين', judgment: 'حكم', role: 'دور وصلاحيات', case_members: 'فريق القضية',
  document: 'مستند', office: 'المكتب', limitation: 'ميعاد تقادم', referral: 'ادعُ واكسب',
};
const ACTION_AR = {
  create: 'إضافة', update: 'تعديل', delete: 'حذف', reverse: 'إلغاء', approve: 'موافقة', reject: 'رفض', login: 'دخول',
  login_failed: 'محاولة دخول غلط', logout_all: 'خروج من كل الأجهزة', password_change: 'تغيير الباسورد', reset_password: 'إعادة تعيين باسورد',
  password_reset_requested: 'طلب استرجاع الباسورد', link: 'ربط', unlink: 'فك ربط', setup: 'إنشاء',
  '2fa_enabled': 'تفعيل التحقق بخطوتين', '2fa_disabled': 'إيقاف التحقق بخطوتين', '2fa_recovery_used': 'دخول بكود استرجاع', login_2fa_failed: 'كود تحقق غلط',
  '2fa_recovery_regenerated': 'أكواد استرجاع جديدة',
  password_reset_by_super: 'باسورد مؤقت (بواسطة دعم موكّل)', support_unlock: 'فك قفل الحساب (بواسطة دعم موكّل)',
  support_clear_2fa: 'إيقاف التحقق بخطوتين (بواسطة دعم موكّل)', support_logout_all: 'خروج من كل الأجهزة (بواسطة دعم موكّل)',
  referral_signup: 'مكتب سجّل من دعوتك', referral_reward: 'مكافأة دعوة', referral_approve: 'موافقة على دعوة', referral_reject: 'رفض دعوة', referral_revoke: 'إلغاء مكافأة دعوة',
};
// «الدخول والأمان»: الدخول، والباسوردات، والمستخدمين والصلاحيات
const SECURITY_SQL = " AND (a.action IN ('login','login_failed','logout_all','password_change','reset_password','password_reset_requested','2fa_enabled','2fa_disabled','2fa_recovery_used','login_2fa_failed') OR a.entity IN ('user','role','team','case_members'))";

async function auditLog({ env, officeId, url }) {
  const limit = Math.min(Math.max(parseInt(url.searchParams.get('limit') || '50', 10) || 50, 1), 200);
  const offset = Math.max(parseInt(url.searchParams.get('offset') || '0', 10) || 0, 0);
  const entity = url.searchParams.get('entity');
  const money = url.searchParams.get('money') === '1';
  const security = url.searchParams.get('kind') === 'security';
  let where = 'WHERE a.office_id = ?';
  const binds = [officeId];
  if (entity && /^[a-z_]{2,30}$/.test(entity)) { where += ' AND a.entity = ?'; binds.push(entity); }
  if (security) where += SECURITY_SQL;
  else if (money) where += " AND a.entity IN ('payment','fee','invoice','expense','session_expense','task_expense','trust','client_refund','payroll','period_lock','journal')";
  const { results } = await env.DB.prepare(
    `SELECT a.id, a.action, a.entity, a.entity_id, a.metadata, a.created_at, u.full_name AS user_name, u.phone AS user_phone
     FROM audit_log a LEFT JOIN users u ON u.id = a.user_id AND u.office_id = a.office_id
     ${where} ORDER BY a.id DESC LIMIT ? OFFSET ?`
  ).bind(...binds, limit + 1, offset).all();
  const rows = (results || []).slice(0, limit).map(r => {
    let meta = null;
    try { meta = r.metadata ? JSON.parse(r.metadata) : null; } catch { meta = null; }
    return {
      id: r.id, at: r.created_at, user: r.user_name || r.user_phone || '—',
      action: r.action, action_ar: ACTION_AR[r.action] || r.action,
      entity: r.entity, entity_ar: ENTITY_AR[r.entity] || r.entity || '', entity_id: r.entity_id, metadata: meta,
    };
  });
  return ok(env, { rows, has_more: (results || []).length > limit });
}

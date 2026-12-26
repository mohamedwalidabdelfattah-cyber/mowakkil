// web/js/access.js
// صلاحيات المستخدم الحالي في الواجهة: بتخفي الأقسام والأزرار اللي مش مسموحة.
// ⚠️ ده للراحة بس — الحماية الحقيقية في السيرفر (worker/lib/permissions.js) على كل طلب.
import { apiJson, getToken } from './api.js';
import { countryInfo } from './country.js';
import { setOrgType, orgAllowsView, isCompany } from './org.js';

const KEY = 'mowakkil_access';
let state = null;
try { state = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch {}

// كل شاشة محتاجة صلاحية إيه عشان تظهر في القايمة وتتفتح
export const VIEW_PERMS = {
  cases: 'cases.view', judgments: 'cases.view', limitations: 'cases.view', papers: 'cases.view', roll: 'agenda.view', clients: 'clients.view', agenda: 'agenda.view', tasks: 'tasks.view',
  fees: 'fees.view', money: 'expenses.view', accounting: 'accounting.view', reports: 'reports.view',
  lawyers: 'lawyers.view', search: 'ai.use', team: 'team.manage', subscription: 'subscription.manage',
};

// أزرار جوه الشاشات → الصلاحية المطلوبة (بتستخبى لو مش مسموحة)
const ACTION_GUARDS = [
  ['[data-del-client]', 'clients.delete'],
  ['[data-invite-client],[data-resend-invite],[data-cancel-invite],[data-toggle-active],[data-delete-account]', 'portal.manage'],
  ['[data-toggle-panel="client-panel"]', 'clients.create'],
  ['[data-del-task]', 'tasks.delete'],
  ['[data-edit-task]', 'tasks.edit'],
  ['[data-del-fee],[data-del-payment]', 'fees.delete'],
  ['[data-edit-payment]', 'fees.edit'],
  ['[data-add-payment]', 'fees.create'],
  ['[data-del-invoice]', 'invoices.delete'],
  ['[data-del-expense],[data-del-task-expense]', 'expenses.delete'],
  ['[data-del-lawyer]', 'lawyers.manage'],
  ['[data-case-analyze],[data-ai]', 'ai.use'],
  ['.export-menu,[data-export]', 'export.use'],
];
// وضع الشركة: بوابة الموكل و«ادعُ واكسب» بيستخبوا بالـ CSS (html.org-company في assets/pro.css)

export function getAccessState() { return state; }

/** قبل ما الصلاحيات تتحمّل بنسمح (السيرفر هيرفض لو مش مسموح) */
export function can(perm) {
  if (!perm) return true;
  if (!state?.permissions) return true;
  return state.permissions.includes(perm);
}

export function canView(view) {
  const base = String(view || '').split('-')[0];
  // حاسبة الرسوم القضائية مبنية على القانون المصري — مش بتظهر للمكاتب السعودية
  if (base === 'calc' && !countryInfo().feeCalculator) return false;
  if ((base === 'judgments' || base === 'limitations' || base === 'papers') && !countryInfo().appealDeadlines) return false;
  // وضع الشركة: من غير تحصيل أتعاب ولا فواتير موكل، وفيه سجل المحامين الخارجيين
  if (!orgAllowsView(view)) return false;
  if (base === 'counsel' || base === 'contracts' || base === 'requests') return isCompany() && can('cases.view');
  // تقرير الإدارة القانونية: مدير الإدارة والشريك، أو اللي عنده التقارير والقضايا كلها
  if (base === 'lreport') return isCompany() && (state?.role === 'admin' || state?.role === 'partner'
    || (state?.scope !== 'assigned' && can('cases.view') && can('reports.view')));
  // حزمة العقارات: شركات العقارات بس، ولمدير الإدارة واللي شايفين كل القضايا
  if (base === 'realestate') return isCompany() && state?.org_sector === 'real_estate' && can('cases.view') && (state?.role === 'admin' || state?.scope !== 'assigned');
  return can(VIEW_PERMS[view] || VIEW_PERMS[base]);
}

export async function loadAccess() {
  if (!getToken()) return null;
  try {
    const me = await apiJson('/api/team/me', { skipCache: true });
    state = me;
    try { localStorage.setItem(KEY, JSON.stringify(me)); } catch {}
    setOrgType(me?.org_type);
    // «موظف من الإدارات»: ليه صفحة طلبات لوحدها (مش البرنامج كله)
    if (me?.role === 'requester' && !/\/requests(\.html)?$/.test(location.pathname)) { location.replace('/requests.html'); return state; }
    document.dispatchEvent(new CustomEvent('mowakkil:access-changed', { detail: me }));
  } catch (e) {
    console.warn('access load failed:', e.message);
  }
  return state;
}

export function clearAccess() {
  state = null;
  try { localStorage.removeItem(KEY); } catch {}
}

/** يخفي الأزرار اللي مش مسموحة جوه عنصر (وبيتابع أي محتوى جديد) */
export function guardActions(root) {
  if (!root) return;
  const apply = () => {
    for (const [sel, perm] of ACTION_GUARDS) {
      const allowed = can(perm);
      root.querySelectorAll(sel).forEach(el => el.classList.toggle('perm-hidden', !allowed));
    }
  };
  apply();
  if (root.dataset.guarded) return; // مراقب واحد بس لكل عنصر
  root.dataset.guarded = '1';
  // كان بيلف على كل الصفحة مع كل تغيير صغير في الشاشة (عشرات المرات في الثانية في الجداول الكبيرة)
  // دلوقتي مرة واحدة لكل فريم مهما كان عدد التغييرات
  let queued = false;
  const schedule = () => { if (queued) return; queued = true; requestAnimationFrame(() => { queued = false; apply(); }); };
  new MutationObserver(schedule).observe(root, { childList: true, subtree: true });
  document.addEventListener('mowakkil:access-changed', apply);
}

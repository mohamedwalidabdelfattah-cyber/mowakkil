// web/js/org.js
// نوع الحساب: مكتب محاماة / محامي حر (firm — الافتراضي) أو شركة (company — إدارة شئون قانونية)
// المكاتب: كل حاجة زي ما هي بالظبط. الشركات: الكلمات والقوايم بتتغيّر بس — البيانات واحدة.
const KEY = 'mowakkil_org';

let orgType = 'firm';
try { orgType = localStorage.getItem(KEY) === 'company' ? 'company' : 'firm'; } catch {}
applyOrgClass();

export function isCompany() { return orgType === 'company'; }
export function getOrgType() { return orgType; }

/** بيتنادى لما الصلاحيات تتحمّل (/api/team/me فيها org_type) أو بعد تغيير النوع من الإعدادات */
export function setOrgType(t) {
  const next = t === 'company' ? 'company' : 'firm';
  const changed = next !== orgType;
  orgType = next;
  try { localStorage.setItem(KEY, next); } catch {}
  applyOrgClass();
  return changed;
}

export function clearOrg() {
  orgType = 'firm';
  try { localStorage.removeItem(KEY); } catch {}
  applyOrgClass();
}

function applyOrgClass() {
  try { document.documentElement.classList.toggle('org-company', orgType === 'company'); } catch {}
}

// الكلمات: [مكتب، شركة]
const TERMS = {
  clients: ['الموكلون', 'الجهات والشركات'],
  client: ['الموكل', 'الجهة'],
  newClient: ['موكل جديد', 'جهة جديدة'],
  addClient: ['إضافة موكل', 'إضافة جهة'],
  office: ['المكتب', 'الشركة'],
  officeOwner: ['مالك المكتب', 'مدير الإدارة القانونية'],
  lawyers: ['المحامون', 'فريق الإدارة القانونية'],
  expenses: ['المصاريف', 'المصروفات القانونية'],
};
export function term(key) {
  const t = TERMS[key];
  if (!t) return key;
  return t[orgType === 'company' ? 1 : 0];
}

export const ORG_SIZES = { solo: 'محامي واحد', team: 'من 2 لـ 10', large: 'أكتر من 10 / مجموعة' };
export const SECTORS = { real_estate: 'عقارات وتطوير عقاري', construction: 'مقاولات', industry: 'صناعة وتجارة', finance: 'تمويل وتأمين', other: 'مجال تاني' };
export const ENTITY_TYPES = { parent: 'الشركة الأم', subsidiary: 'شركة تابعة', department: 'إدارة داخلية', external: 'طرف خارجي (عميل / مورد)' };

// أسماء أقسام القائمة في وضع الشركة (المكاتب: الاسم الأصلي زي ما هو)
const COMPANY_MENU_LABELS = { clients: 'الجهات والشركات', lawyers: 'فريق الإدارة القانونية', counsel: 'المحامون الخارجيون' };
export function menuLabel(id, label) {
  return orgType === 'company' ? (COMPANY_MENU_LABELS[id] || label) : label;
}

// الشاشات اللي مش بتظهر للشركات (فواتير الموكل وتحصيل الأتعاب و«ادعُ واكسب»)
const COMPANY_HIDDEN_VIEWS = new Set(['fees', 'fees-pending', 'fees-late', 'money-invoices', 'money-income', 'money-profit']);
export function orgAllowsView(view) {
  if (orgType !== 'company') return true;
  return !COMPANY_HIDDEN_VIEWS.has(String(view || ''));
}

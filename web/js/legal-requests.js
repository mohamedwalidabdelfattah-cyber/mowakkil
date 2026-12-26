// web/js/legal-requests.js
// طلبات الإدارات للشؤون القانونية (حسابات الشركات): الأنواع والأولويات ومدة الرد والمراحل.
// ملف مشترك بين السيرفر والواجهة.

export const REQUEST_TYPES = [
  { id: 'contract_review', label: 'مراجعة عقد', icon: '📑' },
  { id: 'contract_draft', label: 'صياغة عقد', icon: '✍️' },
  { id: 'opinion', label: 'رأي قانوني / استشارة', icon: '💡' },
  { id: 'dispute', label: 'نزاع / إنذار / مطالبة', icon: '⚖️' },
  { id: 'compliance', label: 'تراخيص وامتثال', icon: '🛡️' },
  { id: 'poa', label: 'توكيل / مستندات رسمية', icon: '📜' },
  { id: 'other', label: 'طلب تاني', icon: '📨' },
];
export const typeOf = id => REQUEST_TYPES.find(t => t.id === id) || REQUEST_TYPES[REQUEST_TYPES.length - 1];

// مدة الرد (أيام) حسب الأولوية — بتتحسب من يوم تقديم الطلب لو الطالب ما حددش ميعاد
export const PRIORITIES = [
  { id: 'urgent', label: 'عاجل جداً', days: 1, tone: 'bad' },
  { id: 'high', label: 'مستعجل', days: 3, tone: 'warn' },
  { id: 'normal', label: 'عادي', days: 7, tone: 'info' },
  { id: 'low', label: 'مش مستعجل', days: 14, tone: 'gray' },
];
export const priorityOf = id => PRIORITIES.find(p => p.id === id) || PRIORITIES[2];

export const REQUEST_STATUSES = {
  new: { label: 'جديد', icon: '🆕', tone: 'info' },
  in_review: { label: 'قيد الدراسة', icon: '🔍', tone: 'warn' },
  needs_info: { label: 'مستني معلومات من الطالب', reqLabel: 'محتاجين منك معلومات', icon: '❓', tone: 'bad' },
  done: { label: 'تم', icon: '✅', tone: 'ok' },
  rejected: { label: 'اترفض', icon: '⛔', tone: 'gray' },
};
export const statusOf = s => REQUEST_STATUSES[s] || REQUEST_STATUSES.new;
export const OPEN_REQUEST = ['new', 'in_review', 'needs_info'];

// النقلات المسموحة للفريق القانوني (الطالب بيرد بس — ورده بيرجّع «محتاج معلومات» لـ«قيد الدراسة»)
export const REQUEST_TRANSITIONS = {
  new: [{ to: 'in_review', label: '🔍 ابدأ الدراسة' }, { to: 'needs_info', label: '❓ اطلب معلومات' }, { to: 'done', label: '✅ تم' }, { to: 'rejected', label: '⛔ رفض' }],
  in_review: [{ to: 'needs_info', label: '❓ اطلب معلومات' }, { to: 'done', label: '✅ تم' }, { to: 'rejected', label: '⛔ رفض' }],
  needs_info: [{ to: 'in_review', label: '🔍 رجوع للدراسة' }, { to: 'done', label: '✅ تم' }, { to: 'rejected', label: '⛔ رفض' }],
  done: [{ to: 'in_review', label: '↩️ إعادة فتح' }],
  rejected: [{ to: 'in_review', label: '↩️ إعادة فتح' }],
};
export const canMove = (from, to) => (REQUEST_TRANSITIONS[from] || []).some(t => t.to === to);

const pad = n => String(n).padStart(2, '0');
export function addDays(iso, n) {
  const d = new Date(iso + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}
/** ميعاد الرد: اللي الطالب اختاره (لو بعد النهارده)، وإلا النهارده + مدة الأولوية */
export function slaDue(priority, today, wanted = null) {
  if (wanted && /^\d{4}-\d{2}-\d{2}$/.test(wanted) && wanted >= today) return wanted;
  return addDays(today, priorityOf(priority).days);
}
export const isOverdue = (r, today) => !!(r && OPEN_REQUEST.includes(r.status) && r.due_date && r.due_date < today);
export function daysBetween(a, b) {
  return Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000);
}

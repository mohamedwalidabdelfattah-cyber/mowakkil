// web/js/contracts.js
// سجل العقود (وضع الشركة): الأنواع والحالات ومين يقدر ينقل العقد لأنهي حالة، وحساب آخر ميعاد للإخطار.
// ملف مشترك بين السيرفر (worker/routes/contracts.js + الفحص اليومي) والواجهة — مفيهوش أي import.

export const CONTRACT_TYPES = [
  { id: 'sale',        label: 'بيع / شراء' },
  { id: 'lease',       label: 'إيجار' },
  { id: 'supply',      label: 'توريد' },
  { id: 'services',    label: 'خدمات / مقاولة من الباطن' },
  { id: 'construction', label: 'مقاولات وإنشاءات' },
  { id: 'employment',  label: 'عمل' },
  { id: 'agency',      label: 'وكالة / توزيع' },
  { id: 'partnership', label: 'شراكة / مساهمين' },
  { id: 'nda',         label: 'سرية (NDA)' },
  { id: 'loan',        label: 'قرض / تمويل' },
  { id: 'real_estate', label: 'تطوير وتسويق عقاري' },
  { id: 'other',       label: 'تاني' },
];
export const CONTRACT_TYPE_IDS = CONTRACT_TYPES.map(t => t.id);

// المراحل بالترتيب — والحالة الأخيرة (منتهي / اتفسخ) بتقفل العقد
export const CONTRACT_STATUSES = [
  { id: 'draft',      label: 'مسودة',          icon: '📝', tone: 'gray' },
  { id: 'review',     label: 'مراجعة قانونية', icon: '🔍', tone: 'warn' },
  { id: 'approved',   label: 'معتمد',          icon: '✅', tone: 'info' },
  { id: 'signed',     label: 'اتوقّع',          icon: '✍️', tone: 'info' },
  { id: 'active',     label: 'ساري',           icon: '🟢', tone: 'ok' },
  { id: 'expired',    label: 'انتهى',          icon: '⏹', tone: 'gray' },
  { id: 'terminated', label: 'اتفسخ',          icon: '✖️', tone: 'bad' },
];
export const CONTRACT_STATUS_IDS = CONTRACT_STATUSES.map(s => s.id);
export const OPEN_STATUSES = ['draft', 'review', 'approved', 'signed', 'active'];
export const statusOf = id => CONTRACT_STATUSES.find(s => s.id === id) || CONTRACT_STATUSES[0];
export const typeLabel = id => CONTRACT_TYPES.find(t => t.id === id)?.label || '';

// النقلات المسموحة. approve = محتاجة صلاحية اعتماد (مالك الحساب أو شريك)
export const TRANSITIONS = {
  draft:      [{ to: 'review', label: '🔍 ابعت للمراجعة القانونية' }, { to: 'terminated', label: '✖️ إلغاء' }],
  review:     [{ to: 'approved', label: '✅ اعتماد', approve: true }, { to: 'draft', label: '↩️ رجّعه للتعديل' }, { to: 'terminated', label: '✖️ إلغاء' }],
  approved:   [{ to: 'signed', label: '✍️ اتوقّع' }, { to: 'review', label: '↩️ رجّعه للمراجعة' }, { to: 'terminated', label: '✖️ إلغاء' }],
  signed:     [{ to: 'active', label: '🟢 بقى ساري' }, { to: 'terminated', label: '✖️ فسخ' }],
  active:     [{ to: 'expired', label: '⏹ انتهى' }, { to: 'terminated', label: '✖️ فسخ' }],
  expired:    [],
  terminated: [],
};
export function canTransition(from, to) {
  return (TRANSITIONS[from] || []).find(t => t.to === to) || null;
}

// التنبيهات: قبل النهاية بـ 90 و60 و30 و7 أيام ويومها — وقبل آخر ميعاد للإخطار بـ 30 و14 و7 ويوم ويومه
export const CONTRACT_REMINDER_DAYS = [90, 60, 30, 7, 0];
export const NOTICE_REMINDER_DAYS = [30, 14, 7, 1, 0];

export const isISODate = v => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v + 'T00:00:00Z'));

export function addDaysISO(day, n) {
  const d = new Date(day + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

// إضافة شهور مع تثبيت آخر الشهر (31 يناير + شهر = 28/29 فبراير، مش 3 مارس)
export function addMonthsISO(day, months) {
  const [y, m, d] = day.split('-').map(Number);
  const total = (m - 1) + months;
  const ny = y + Math.floor(total / 12);
  const nm = ((total % 12) + 12) % 12;
  const last = new Date(Date.UTC(ny, nm + 1, 0)).getUTCDate();
  return `${ny}-${String(nm + 1).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`;
}

// آخر يوم ينفع تبعت فيه إخطار بعدم التجديد = تاريخ النهاية ناقص مدة الإخطار (للعقود اللي بتتجدد لوحدها بس)
export function noticeDate(endDate, noticeDays, autoRenew) {
  if (!autoRenew || !isISODate(endDate)) return null;
  const n = Number(noticeDays);
  if (!Number.isInteger(n) || n <= 0) return null;
  return addDaysISO(endDate, -n);
}

export function daysLeft(today, day) {
  if (!isISODate(day)) return null;
  return Math.round((Date.parse(day + 'T00:00:00Z') - Date.parse(today + 'T00:00:00Z')) / 86400000);
}

// أهم تنبيه للعقد النهارده (للقايمة والرئيسية): ميعاد الإخطار قبل النهاية لأنه بيجدد العقد غصب عن الشركة
export function contractAlert(c, today) {
  if (!c || !['signed', 'active'].includes(c.status)) return null;
  const n = daysLeft(today, c.notice_date);
  if (n !== null && n >= 0 && n <= 30) {
    return { kind: 'notice', days: n, tone: n <= 7 ? 'bad' : 'warn', text: n === 0 ? 'النهارده آخر يوم للإخطار بعدم التجديد' : `باقي ${n} يوم على آخر ميعاد للإخطار بعدم التجديد` };
  }
  const e = daysLeft(today, c.end_date);
  if (e !== null && e < 0) return { kind: 'ended', days: e, tone: 'bad', text: 'تاريخ النهاية عدّى' };
  if (e !== null && e <= 90) {
    return { kind: 'expiry', days: e, tone: e <= 30 ? 'bad' : 'warn', text: e === 0 ? 'العقد بيخلص النهارده' : `بيخلص بعد ${e} يوم` };
  }
  return null;
}

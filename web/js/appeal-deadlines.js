// web/js/appeal-deadlines.js
// حساب آخر ميعاد للطعن في الأحكام (مصر) — نفس الملف بيستخدمه السيرفر (worker/routes/judgments.js) والشاشة والاختبارات.
// ⚠️ حاسبة استرشادية: المحامي مسؤول عن مراجعة الميعاد. كل قاعدة هنا متاخدة من نص مادة اتراجع في مكتبة القوانين:
//   م 15 مرافعات: يوم الإعلان أو حدوث الأمر المجري للميعاد مش بيتحسب، والميعاد بينقضي بانقضاء آخر يوم.
//   م 16 مرافعات: ميعاد مسافة يوم لكل 50 كم (والكسر فوق 30 كم يوم)، بحد أقصى 4 أيام، و15 يوم لمناطق الحدود.
//   م 17 مرافعات: ميعاد المسافة لمن موطنه في الخارج 60 يوم.
//   م 18 مرافعات: لو آخر يوم صادف عطلة رسمية يمتد لأول يوم عمل بعدها.
//   م 213 مرافعات: الميعاد من تاريخ صدور الحكم، ومن تاريخ إعلانه لو المحكوم عليه غاب عن كل الجلسات ومقدمش مذكرة (وحالات انقطاع الخصومة).
// الجنايات والجنح: مش متحسوبة هنا عمداً (قانون الإجراءات الجنائية الجديد) — الميعاد بيتكتب يدوي.

export const APPEAL_TYPES = [
  { id: 'appeal', short: 'الاستئناف', label: 'استئناف', days: 40, basis: ['proc', 227], note: 'ميعاد الاستئناف أربعون يوماً ما لم ينص القانون على غير ذلك.' },
  { id: 'appeal-urgent', short: 'الاستئناف المستعجل', label: 'استئناف حكم مستعجل', days: 15, basis: ['proc', 227], note: 'خمسة عشر يوماً في المواد المستعجلة أياً كانت المحكمة.' },
  { id: 'cassation', short: 'الطعن بالنقض', label: 'طعن بالنقض', days: 60, basis: ['proc', 252], note: 'ميعاد الطعن بالنقض ستون يوماً.' },
  { id: 'reconsideration', short: 'الالتماس', label: 'التماس إعادة النظر', days: 40, basis: ['proc', 242], note: 'أربعون يوماً — وفي حالات الغش والتزوير وشهادة الزور والورقة المحتجزة بيبدأ من يوم ظهورها (م 242).' },
  { id: 'payment-order', short: 'التظلم من أمر الأداء', label: 'تظلم من أمر أداء', days: 10, basis: ['proc', 206], note: 'عشرة أيام من تاريخ إعلان الأمر للمدين.', fromService: true },
  { id: 'admin-supreme', short: 'الطعن أمام الإدارية العليا', label: 'طعن أمام الإدارية العليا', days: 60, basis: ['council', 44], note: 'ستون يوماً من تاريخ صدور الحكم المطعون فيه.' },
  { id: 'manual', short: 'الطعن', label: 'ميعاد تاني (أكتبه بنفسي)', days: null, basis: null, note: 'للطعون الجنائية وأي ميعاد خاص: اكتب عدد الأيام بنفسك من النص اللي بتطبقه.' },
];
export const appealType = id => APPEAL_TYPES.find(t => t.id === id) || null;

// عطلات رسمية ثابتة التاريخ (شهر-يوم). الحكومة أحياناً بتنقلها ليوم تاني بقرار، والأعياد الهجرية وشم النسيم
// مش ثابتة — دي بتتضاف يدوي في «عطلات إضافية». الجمعة إجازة أسبوعية.
export const FIXED_HOLIDAYS = {
  '01-07': 'عيد الميلاد المجيد', '01-25': 'عيد الشرطة وثورة 25 يناير', '04-25': 'عيد تحرير سيناء',
  '05-01': 'عيد العمال', '06-30': 'ذكرى 30 يونيو', '07-23': 'عيد ثورة 23 يوليو', '10-06': 'عيد القوات المسلحة',
};

const ISO = /^(\d{4})-(\d{2})-(\d{2})$/;
export function isISODate(s) {
  const m = ISO.exec(String(s || ''));
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
}
export function addDays(iso, n) {
  const d = new Date(iso + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
export function daysBetween(a, b) {
  return Math.round((new Date(b + 'T00:00:00Z') - new Date(a + 'T00:00:00Z')) / 86400000);
}
const weekday = iso => new Date(iso + 'T00:00:00Z').getUTCDay(); // 5 = الجمعة

/** ميعاد المسافة (م 16 و17): بالكيلومترات، أو «حدود»، أو «خارج» */
export function distanceDays({ km = 0, zone = '' } = {}) {
  if (zone === 'abroad') return 60;
  if (zone === 'border') return 15;
  const k = Math.max(0, Math.floor(Number(km) || 0));
  const days = Math.floor(k / 50) + (k % 50 > 30 ? 1 : 0);
  return Math.min(days, 4);
}

const DAY_NAMES = ['الأحد', 'الاتنين', 'التلات', 'الأربع', 'الخميس', 'الجمعة', 'السبت'];
/**
 * سبب إن اليوم ده عطلة (أو null لو يوم عمل)
 * extra: تواريخ (نص) أو [{ date, label }] من قايمة عطلات المكتب — weekend: أيام الإجازة الأسبوعية (0 = الأحد … 5 = الجمعة، 6 = السبت)
 */
export function holidayReason(iso, extra = [], weekend = [5]) {
  const wd = weekday(iso);
  if (wd === 5 || weekend.includes(wd)) return DAY_NAMES[wd] + (wd === 5 ? '' : ' — إجازة أسبوعية حسب إعداد المكتب');
  const fixed = FIXED_HOLIDAYS[iso.slice(5)];
  if (fixed) return fixed;
  for (const h of extra) {
    if (h === iso) return 'عطلة رسمية (مضافة)';
    if (h && h.date === iso) return h.label || 'عطلة (من قايمة المكتب)';
  }
  return null;
}

/** «2027-04-10، 2027-04-11» أو سطور → قايمة تواريخ صحيحة */
export function parseHolidays(text) {
  return [...new Set(String(text || '').split(/[\s,،؛;]+/).filter(isISODate))].sort();
}

/**
 * يحسب آخر يوم للطعن.
 * @param {object} o
 *   type: id من APPEAL_TYPES — days: عدد الأيام (للنوع manual أو لو عايز تغيّره)
 *   startDate: تاريخ صدور الحكم أو تاريخ الإعلان (حسب startBasis) — YYYY-MM-DD
 *   startBasis: 'judgment' | 'service'
 *   distance: { km, zone } — اختياري
 *   holidays: تواريخ عطلات إضافية (YYYY-MM-DD)
 *   today: النهارده (عشان «فاضل كام يوم»)
 * @returns {{ ok, error?, deadline, rawDeadline, days, distance, extendedBy, steps[], warnings[], basis, left }}
 */
export function computeDeadline(o = {}) {
  const t = appealType(o.type);
  if (!t) return { ok: false, error: 'اختار نوع الطعن' };
  const days = t.days ?? Math.floor(Number(o.days));
  if (!Number.isFinite(days) || days < 1 || days > 400) return { ok: false, error: 'اكتب عدد أيام الميعاد' };
  if (!isISODate(o.startDate)) return { ok: false, error: o.startBasis === 'service' ? 'اكتب تاريخ إعلان الحكم' : 'اكتب تاريخ صدور الحكم' };
  const startBasis = t.fromService ? 'service' : (o.startBasis === 'service' ? 'service' : 'judgment');
  const dist = distanceDays(o.distance || {});
  const holidays = Array.isArray(o.holidays) ? o.holidays.filter(isISODate) : parseHolidays(o.holidays);
  // قايمة عطلات المكتب ([{date,label}]) + أيام الإجازة الأسبوعية من إعداد المكتب (الجمعة دايماً)
  const office = Array.isArray(o.officeHolidays) ? o.officeHolidays.filter(h => h && isISODate(h.date)) : [];
  const weekend = [...new Set([5, ...(Array.isArray(o.weekend) ? o.weekend.filter(n => Number.isInteger(n) && n >= 0 && n <= 6) : [])])];
  const extra = [...holidays, ...office];

  const steps = [];
  const startLabel = startBasis === 'service' ? 'تاريخ إعلان الحكم' : 'تاريخ صدور الحكم';
  steps.push(`${startLabel}: ${o.startDate} — اليوم ده نفسه مش بيتحسب (م 15 مرافعات).`);
  const raw = addDays(o.startDate, days);
  steps.push(`+ ${days} يوم (${t.basis ? `م ${t.basis[1]} ${t.basis[0] === 'council' ? 'مجلس الدولة' : 'مرافعات'}` : 'ميعاد مكتوب يدوي'}) = ${raw}.`);
  let deadline = raw;
  if (dist) {
    deadline = addDays(deadline, dist);
    steps.push(`+ ${dist} يوم ميعاد مسافة (م ${o.distance?.zone === 'abroad' ? 17 : 16} مرافعات) = ${deadline}.`);
  }
  let extendedBy = 0;
  for (let guard = 0; guard < 30; guard++) {
    const why = holidayReason(deadline, extra, weekend);
    if (!why) break;
    const next = addDays(deadline, 1);
    steps.push(`${deadline} عطلة (${why}) → يمتد لـ ${next} (م 18 مرافعات).`);
    deadline = next;
    extendedBy++;
  }

  const warnings = [];
  if (t.id === 'manual') warnings.push('الميعاد ده مكتوب يدوي — اتأكد من عدد الأيام من النص اللي بتطبقه.');
  if (t.id === 'reconsideration') warnings.push('في حالات الغش أو التزوير أو شهادة الزور أو الورقة المحتجزة، الميعاد بيبدأ من يوم ظهورها مش من صدور الحكم.');
  if (startBasis === 'judgment' && t.id !== 'payment-order') warnings.push('لو موكلك غاب عن كل الجلسات ومقدمش مذكرة، أو اتقطعت الخصومة، الميعاد بيبدأ من إعلان الحكم مش من صدوره (م 213 مرافعات).');
  if (o.officeHolidays) warnings.push('العطلات المتغيرة متاخدة من «قايمة عطلات المكتب» — الأعياد الهجرية فيها تقريبية، راجع قرار الدولة وأي عطلة بقرار لو آخر يوم قريب منها.');
  else warnings.push('الأعياد الهجرية وشم النسيم وأي عطلة بقرار حكومي مش بتتحسب لوحدها — ضيفها في «عطلات إضافية» لو آخر يوم قريب منها.');
  if (weekend.includes(6)) warnings.push('السبت متحسوب إجازة حسب إعداد المكتب — تأكد من عمل الدائرة والقلم يوم السبت.');

  const left = isISODate(o.today) ? daysBetween(o.today, deadline) : null;
  return { ok: true, deadline, rawDeadline: raw, days, distance: dist, extendedBy, startBasis, steps, warnings, basis: t.basis, left, type: t.id };
}

/** «فاضل 5 أيام» / «النهارده آخر يوم» / «فات من 3 أيام» */
export function leftLabel(left) {
  if (left === null || left === undefined) return '';
  if (left > 1) return `فاضل ${left} يوم`;
  if (left === 1) return 'بكرة آخر يوم';
  if (left === 0) return 'النهارده آخر يوم';
  return `الميعاد فات من ${-left} يوم`;
}

/** أيام التنبيه قبل الميعاد */
export const REMINDER_DAYS = [7, 3, 1, 0];

// web/js/small-tools.js — أدوات صغيرة بتشتغل على الجهاز (من غير سيرفر): التفقيط، الهجري↔الميلادي والمدة،
// فوائد التأخير (م 226 و227 و232 مدني)، ومستحقات العامل بالأرقام اللي المحامي بيدخلها.
// منطق صافي — بيتختبر في tests/small-tools.test.js

// ── التفقيط ──
const ONES = ['', 'واحد', 'اثنان', 'ثلاثة', 'أربعة', 'خمسة', 'ستة', 'سبعة', 'ثمانية', 'تسعة', 'عشرة',
  'أحد عشر', 'اثنا عشر', 'ثلاثة عشر', 'أربعة عشر', 'خمسة عشر', 'ستة عشر', 'سبعة عشر', 'ثمانية عشر', 'تسعة عشر'];
const TENS = ['', '', 'عشرون', 'ثلاثون', 'أربعون', 'خمسون', 'ستون', 'سبعون', 'ثمانون', 'تسعون'];
const HUNDREDS = ['', 'مائة', 'مائتان', 'ثلاثمائة', 'أربعمائة', 'خمسمائة', 'ستمائة', 'سبعمائة', 'ثمانمائة', 'تسعمائة'];
// [مفرد، مثنى، جمع (3-10)، تمييز (11+)]
const SCALES = [null, ['ألف', 'ألفان', 'آلاف', 'ألف'], ['مليون', 'مليونان', 'ملايين', 'مليون'], ['مليار', 'ملياران', 'مليارات', 'مليار']];

function below1000(n) {
  const h = Math.floor(n / 100), r = n % 100, parts = [];
  if (h) parts.push(HUNDREDS[h]);
  if (r) parts.push(r < 20 ? ONES[r] : (r % 10 ? `${ONES[r % 10]} و${TENS[Math.floor(r / 10)]}` : TENS[r / 10]));
  return parts.join(' و');
}

/** رقم صحيح (لحد 999 مليار) بالحروف: 2500 → «ألفان وخمسمائة» */
export function numberToArabicWords(n) {
  n = Math.floor(Math.abs(Number(n) || 0));
  if (n === 0) return 'صفر';
  if (n >= 1e12) return String(n);
  const groups = [];
  for (let i = 0; n > 0; i++, n = Math.floor(n / 1000)) groups.push([n % 1000, i]);
  return groups.reverse().filter(([g]) => g).map(([g, i]) => {
    if (!i) return below1000(g);
    const [one, two, few, many] = SCALES[i];
    if (g === 1) return one;
    if (g === 2) return two;
    if (g <= 10) return `${below1000(g)} ${few}`;
    return `${below1000(g)} ${many}`;
  }).join(' و');
}

/** المبلغ بالحروف بصيغة العقود: «فقط ألف ومائتان جنيه مصري وخمسون قرشاً لا غير» */
export function tafqeet(amount, cur = { main: 'جنيه مصري', sub: 'قرشاً', subOf: 100 }) {
  const v = Math.round(Math.abs(Number(amount) || 0) * cur.subOf);
  const main = Math.floor(v / cur.subOf), sub = v % cur.subOf;
  const parts = [];
  if (main || !sub) parts.push(`${numberToArabicWords(main)} ${cur.main}`);
  if (sub) parts.push(`${numberToArabicWords(sub)} ${cur.sub}`);
  return `فقط ${parts.join(' و')} لا غير`;
}

// ── الهجري والميلادي ──
const HIJRI_FMT = typeof Intl !== 'undefined'
  ? new Intl.DateTimeFormat('en-u-ca-islamic-umalqura-nu-latn', { timeZone: 'UTC', year: 'numeric', month: 'numeric', day: 'numeric' })
  : null;
export const HIJRI_MONTHS = ['محرم', 'صفر', 'ربيع الأول', 'ربيع الآخر', 'جمادى الأولى', 'جمادى الآخرة', 'رجب', 'شعبان', 'رمضان', 'شوال', 'ذو القعدة', 'ذو الحجة'];
const utc = iso => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10));
const isoOf = ms => new Date(ms).toISOString().slice(0, 10);

/** ميلادي (YYYY-MM-DD) → { y, m, d } هجري (أم القرى) */
export function toHijri(iso) {
  const p = Object.fromEntries(HIJRI_FMT.formatToParts(new Date(utc(iso))).map(x => [x.type, x.value]));
  return { y: parseInt(p.year, 10), m: parseInt(p.month, 10), d: parseInt(p.day, 10) };
}

/** هجري → ميلادي (YYYY-MM-DD)، أو null لو التاريخ مش موجود (مثلاً 30 في شهر 29 يوم) */
export function fromHijri(y, m, d) {
  y = +y; m = +m; d = +d;
  if (!(y > 0 && m >= 1 && m <= 12 && d >= 1 && d <= 30)) return null;
  const guess = Date.UTC(622, 6, 16) + Math.round(((y - 1) * 354.36707 + (m - 1) * 29.530589 + (d - 1)) * 86400000);
  for (let k = -45; k <= 45; k++) {
    const ms = guess + k * 86400000;
    const h = toHijri(isoOf(ms));
    if (h.y === y && h.m === m && h.d === d) return isoOf(ms);
  }
  return null;
}

/** المدة بين تاريخين بالسنين والشهور والأيام (للسن ومدد الخدمة) */
export function durationYMD(from, to) {
  let [a, b] = [from, to].map(s => s.slice(0, 10));
  const neg = a > b; if (neg) [a, b] = [b, a];
  // نزوّد شهور على البداية (ونقص اليوم لآخر الشهر لو مش موجود) لحد ما نعدّي النهاية
  const addM = n => { const Y = +a.slice(0, 4), M = +a.slice(5, 7) - 1 + n, D = +a.slice(8, 10);
    const last = new Date(Date.UTC(Y, M + 1, 0)).getUTCDate(); return Date.UTC(Y, M, Math.min(D, last)); };
  let months = (+b.slice(0, 4) - +a.slice(0, 4)) * 12 + (+b.slice(5, 7) - +a.slice(5, 7));
  if (addM(months) > utc(b)) months -= 1;
  const y = Math.floor(months / 12), m = months % 12, d = Math.round((utc(b) - addM(months)) / 86400000);
  return { y, m, d, days: Math.round((utc(b) - utc(a)) / 86400000), neg };
}

// ── فوائد التأخير (القانون المدني المصري) ──
export const LEGAL_RATES = { civil: 4, commercial: 5 }; // م 226
export const MAX_AGREED_RATE = 7; // م 227 (المسائل المدنية)

/**
 * فوائد بسيطة من تاريخ المطالبة القضائية (أو التاريخ المتفق عليه) لحد الوفاء.
 * م 232: مفيش فوايد على متجمد الفوايد، ومجموعها ما يزيدش عن رأس المال — في المدني (التجاري ليه قواعده وعاداته).
 * @returns {{ days, rate, interest, capped, total, note }}
 */
export function legalInterest({ principal, from, to, kind = 'civil', agreedRate = null }) {
  const P = Math.max(0, Number(principal) || 0);
  const days = Math.max(0, Math.round((utc(to) - utc(from)) / 86400000));
  let rate = LEGAL_RATES[kind] ?? 4, note = '';
  if (agreedRate !== null && agreedRate !== '' && Number(agreedRate) >= 0) {
    rate = Number(agreedRate);
    if (kind === 'civil' && rate > MAX_AGREED_RATE) { rate = MAX_AGREED_RATE; note = 'السعر المتفق عليه أكتر من 7% — بيتخفض لـ 7% (م 227 مدني)'; }
  }
  let interest = Math.round(P * rate / 100 * days / 365 * 100) / 100;
  let capped = false;
  if (kind === 'civil' && interest > P) { interest = P; capped = true; }
  return { days, rate, interest, capped, total: Math.round((P + interest) * 100) / 100, note };
}

// ── مستحقات العامل (بالأرقام اللي المحامي بيدخلها — مش بنفترض نص قانوني) ──
/**
 * @param {{ wage, unpaidMonths, leaveDays, compMonths, other }} a — الأجر الشهري، وشهور أجر متأخرة،
 *   ورصيد إجازات ما اتصرفش (بالأيام)، وشهور تعويض (اللي المحامي شايفها حسب القانون والعقد)، وأي مبالغ تانية.
 */
export function workerDues({ wage, unpaidMonths = 0, leaveDays = 0, compMonths = 0, other = 0 }) {
  const W = Math.max(0, Number(wage) || 0), day = W / 30;
  const r2 = x => Math.round(x * 100) / 100;
  const items = [
    { key: 'wages', label: 'أجور متأخرة', amount: r2(W * (Number(unpaidMonths) || 0)) },
    { key: 'leave', label: 'مقابل رصيد الإجازات', amount: r2(day * (Number(leaveDays) || 0)) },
    { key: 'comp', label: 'التعويض', amount: r2(W * (Number(compMonths) || 0)) },
    { key: 'other', label: 'مبالغ تانية', amount: r2(Number(other) || 0) },
  ];
  return { dailyWage: r2(day), items, total: r2(items.reduce((s, i) => s + i.amount, 0)) };
}

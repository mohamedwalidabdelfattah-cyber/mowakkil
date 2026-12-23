// web/js/court-fees.js — حاسبة الرسوم القضائية (القانون 90 لسنة 1944 المعدّل بالقانون 126 لسنة 2009)
// محرك خالص: بتستخدمه الشاشة والـ Worker (/api/fee-calc) والاختبارات.
// استرشادي: مش بيشمل رسم صندوق الخدمات الصحية والاجتماعية ولا الدمغات ولا رسوم الإعلان والصور.

export const FEE_LAW = 'قانون الرسوم القضائية 90 لسنة 1944 المعدّل بالقانون 126 لسنة 2009';

// م 1 فقرة أولى: الرسم النسبي على الدعاوى معلومة القيمة (ما اتغيرش في 2009)
export const BRACKETS = [
  { upto: 250,      rate: 0.02 },
  { upto: 2000,     rate: 0.03 },
  { upto: 4000,     rate: 0.04 },
  { upto: Infinity, rate: 0.05 },
];

// الدرجات: id → { label, fixed (مجهولة القيمة)، known (ينفع معلومة القيمة؟)، basis }
export const DEGREES = [
  { id: 'partial',         label: 'دعوى جزئية',                              fixed: 5,  known: true,  basis: 'م 1' },
  { id: 'primary',         label: 'دعوى كلية (ابتدائية)',                      fixed: 15, known: true,  basis: 'م 1' },
  { id: 'urgent',          label: 'قضاء مستعجل',                              fixed: 10, known: false, basis: 'م 1' },
  { id: 'bankruptcy',      label: 'شهر إفلاس / صلح واقٍ',                     fixed: 50, known: false, basis: 'م 1' },
  { id: 'appeal-primary',  label: 'استئناف أمام المحكمة الابتدائية',            fixed: 10, known: true,  basis: 'م 3' },
  { id: 'appeal-urgent',   label: 'استئناف حكم مستعجل أمام الابتدائية',        fixed: 15, known: false, basis: 'م 3' },
  { id: 'appeal-high',     label: 'استئناف أمام محكمة الاستئناف',              fixed: 30, known: true,  basis: 'م 3' },
  { id: 'cassation',       label: 'طعن بالنقض',                               fixed: 75, known: false, basis: 'م 4', always: true },
  { id: 'cassation-stay',  label: 'طلب وقف تنفيذ أمام النقض',                  fixed: 40, known: false, basis: 'م 4', always: true },
];
// الأسماء القديمة اللي الـ API كان بياخدها
const LEGACY = { 'جزئي': 'partial', 'ابتدائي': 'primary', 'استئناف': 'appeal-high' };

export function proportionalFee(value) {
  let remaining = Math.max(0, Number(value) || 0), fee = 0, last = 0;
  for (const t of BRACKETS) {
    if (remaining <= 0) break;
    const span = Math.min(remaining, t.upto - last);
    fee += span * t.rate; remaining -= span; last = t.upto;
  }
  return Math.round(fee * 100) / 100;
}

// م 9 (بعد 126/2009): الرسم النسبي بيتحصّل مقدماً على قيمة محدودة حسب قيمة الدعوى، ويتسوّى بعد الحكم على اللي اتحكم بيه
export function upfrontBase(value) {
  const v = Math.max(0, Number(value) || 0);
  const cap = v <= 40000 ? 1000 : v <= 100000 ? 2000 : v <= 1000000 ? 5000 : 10000;
  return Math.min(v, cap);
}

export function calcCourtFee({ value, known = 'known', degree = 'primary' } = {}) {
  const id = LEGACY[degree] || degree;
  const d = DEGREES.find(x => x.id === id) || DEGREES[1];
  const isKnown = known !== 'unknown' && d.known && !d.always;
  const out = { degree: d.id, degreeLabel: d.label, law: FEE_LAW, basis: d.basis };
  if (!isKnown) {
    return { ...out, kind: 'fixed', fee: d.fixed, fullFee: d.fixed,
      note: `رسم ثابت ${d.fixed} جنيه (${d.basis}).` };
  }
  const v = Math.max(0, Number(value) || 0);
  const base = upfrontBase(v);
  const fee = proportionalFee(base);
  const fullFee = proportionalFee(v);
  return { ...out, kind: 'proportional', value: v, base, fee, fullFee,
    note: base < v
      ? `رسم نسبي بيتحصّل مقدماً على ${base.toLocaleString('en-US')} جنيه بس من قيمة الدعوى (م 9)، ويتسوّى بعد الحكم على أساس اللي اتحكم بيه — لو اتحكم بالقيمة كلها يوصل لحوالي ${fullFee.toLocaleString('en-US')} جنيه.`
      : `رسم نسبي على قيمة الدعوى كلها (${d.basis}، م 9).` };
}

export const FEE_DISCLAIMER = 'تقدير استرشادي حسب ' + FEE_LAW + ' (نص منقول من مصادر قانونية ومش متطابق مع الجريدة الرسمية). ' +
  'مش بيشمل رسم صندوق الخدمات الصحية والاجتماعية ولا الدمغات ولا رسوم الإعلان والصور، وفيه زيادات في رسوم الخدمات اتعلنت في 2025. راجع قلم الكتاب دايماً.';

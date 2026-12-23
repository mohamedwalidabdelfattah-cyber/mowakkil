// web/js/limitation.js
// حاسبة التقادم (مصر) — نفس الملف بيستخدمه السيرفر (worker/routes/limitations.js) والشاشة والاختبارات.
// ⚠️ حاسبة استرشادية: المحامي مسؤول عن مراجعة المدة. كل قاعدة هنا من نص مادة اتراجع في مكتبة القوانين (laws-articles-v3.sql):
//   م 374 مدني: 15 سنة أصلاً — م 375: 5 سنين للحقوق الدورية المتجددة — م 376: 5 سنين لحقوق المهنيين —
//   م 377: 3 سنين للضرائب والرسوم — م 378: سنة لحقوق التجار والصناع والعمال (مع يمين الاستيثاق) —
//   م 379: بداية 376 و378 من إتمام العمل، ولو اتحرر بيها سند → 15 سنة —
//   م 380: المدة بالأيام، اليوم الأول مش بيتحسب، وبتكمل بانقضاء آخر يوم —
//   م 381: من يوم ما الدين يبقى مستحق الأداء —
//   م 382: الوقف (مانع ولو أدبي، والأصيل والنائب؛ ونقص الأهلية والغيبة لو المدة أكتر من 5 سنين ومفيش نائب) —
//   م 383 و384: الانقطاع (مطالبة قضائية، تنبيه، حجز، طلب في تفليس أو توزيع، إقرار المدين) —
//   م 385: تقادم جديد بنفس المدة من انتهاء أثر الانقطاع؛ و15 سنة لو اتحكم بالدين نهائياً أو دين السنة واتقطع بإقرار —
//   م 140 و172 و180 و187 و452 و654 و698 و752 مدني — م 68 و254 و465 و531 تجارة.
// آخر يوم لو جه عطلة مش بنمدّه (م 18 مرافعات خاصة بمواعيد المرافعات) — الأمان إنك ترفع قبله.

export const LIMITATION_TYPES = [
  { id: 'general', label: 'التقادم العادي (أي التزام مفيش له نص خاص)', months: 180, basis: ['civil', 374], start: 'تاريخ استحقاق الدين (م 381)' },
  { id: 'periodic', label: 'حق دوري متجدد (أجرة، فوائد، مرتبات، أجور، معاشات)', months: 60, basis: ['civil', 375], start: 'تاريخ استحقاق القسط — كل قسط ليه مدته لوحده' },
  { id: 'professional', label: 'أتعاب محامي/طبيب/مهندس/خبير/سمسار/معلم', months: 60, basis: ['civil', 376], start: 'تاريخ إتمام العمل (م 379)', deed: true },
  { id: 'one-year', label: 'حقوق تاجر أو صانع لغير تاجر، فنادق ومطاعم، أجور عمال وخدم', months: 12, basis: ['civil', 378], start: 'تاريخ إتمام التوريد أو العمل (م 379)', deed: true, oneYear: true },
  { id: 'taxes', label: 'ضرائب ورسوم للدولة أو استرداد اللي اتدفع منها بغير حق', months: 36, basis: ['civil', 377], start: 'نهاية سنة الاستحقاق، أو يوم الدفع في الاسترداد' },
  { id: 'tort', label: 'تعويض عن عمل غير مشروع (مسؤولية تقصيرية)', months: 36, basis: ['civil', 172], start: 'يوم علم المضرور بالضرر وبالمسؤول عنه', long: { months: 180, label: 'يوم وقوع العمل غير المشروع' } },
  { id: 'enrichment', label: 'إثراء بلا سبب', months: 36, basis: ['civil', 180], start: 'يوم علم اللي لحقته الخسارة بحقه في التعويض', long: { months: 180, label: 'يوم نشوء الحق' } },
  { id: 'undue', label: 'استرداد ما دُفع بغير حق', months: 36, basis: ['civil', 187], start: 'يوم علم اللي دفع بحقه في الاسترداد', long: { months: 180, label: 'يوم نشوء الحق' } },
  { id: 'voidable', label: 'إبطال عقد (نقص أهلية، غلط، تدليس، إكراه)', months: 36, basis: ['civil', 140], start: 'زوال نقص الأهلية، أو انكشاف الغلط/التدليس، أو انقطاع الإكراه', long: { months: 180, label: 'تاريخ تمام العقد (للغلط والتدليس والإكراه بس)' }, rights: true },
  { id: 'sale-defect', label: 'ضمان العيب الخفي في المبيع', months: 12, basis: ['civil', 452], start: 'تاريخ تسليم المبيع' },
  { id: 'contractor', label: 'ضمان المهندس والمقاول (تهدّم أو عيب في المباني)', months: 36, basis: ['civil', 654], start: 'وقت حصول التهدّم أو انكشاف العيب' },
  { id: 'labor', label: 'دعاوى عقد العمل', months: 12, basis: ['civil', 698], start: 'تاريخ انتهاء العقد' },
  { id: 'insurance', label: 'دعاوى عقد التأمين', months: 36, basis: ['civil', 752], start: 'وقت حدوث الواقعة اللي نشأت عنها الدعوى' },
  { id: 'commercial', label: 'التزامات التجار بين بعض في معاملاتهم التجارية', months: 84, basis: ['commerce', 68], start: 'تاريخ حلول ميعاد الوفاء', judgmentMonths: 120 },
  { id: 'bill-acceptor', label: 'كمبيالة — دعوى الحامل على القابل', months: 36, basis: ['commerce', 465], start: 'تاريخ الاستحقاق' },
  { id: 'bill-holder', label: 'كمبيالة — دعوى الحامل على المظهرين والساحب', months: 12, basis: ['commerce', 465], start: 'تاريخ الاحتجاج (أو الاستحقاق لو فيها شرط الرجوع بلا مصاريف)' },
  // سنة من تاريخ التقديم (م 531/1 بعد تعديلها بالقانون 156 لسنة 2004 — كانت 6 شهور في نص 1999)
  { id: 'cheque-recourse', label: 'شيك — رجوع الحامل على الساحب والمظهرين', months: 12, basis: ['commerce', 531], start: 'تاريخ تقديمه للوفاء أو انقضاء ميعاد تقديمه' },
  { id: 'cheque-drawee', label: 'شيك — دعوى الحامل على البنك المسحوب عليه', months: 36, basis: ['commerce', 531], start: 'تاريخ تقديمه للوفاء أو انقضاء ميعاد تقديمه' },
  { id: 'carriage', label: 'عقد نقل الأشياء', months: 12, basis: ['commerce', 254], start: 'تاريخ تسليم الشيء للمرسل إليه' },
  { id: 'manual', label: 'مدة تانية (أكتبها بنفسي)', months: null, basis: null, start: 'بداية المدة حسب النص اللي بتطبقه' },
];
export const limitationType = id => LIMITATION_TYPES.find(t => t.id === id) || null;

// أسباب الوقف (م 382)
export const SUSPENSIONS = {
  obstacle: { label: 'مانع يتعذر معه على الدائن المطالبة (ولو أدبي)', basis: ['civil', 382] },
  agent: { label: 'علاقة أصيل ونائب', basis: ['civil', 382] },
  incapacity: { label: 'نقص أهلية أو غيبة أو عقوبة جناية من غير نائب', basis: ['civil', 382], overFiveYears: true },
};
// أسباب الانقطاع (م 383 و384 و385)
export const INTERRUPTIONS = {
  claim: { label: 'مطالبة قضائية (رفع دعوى ولو أمام محكمة مش مختصة)', basis: ['civil', 383], lasting: true },
  notice: { label: 'تنبيه (إنذار رسمي على يد محضر)', basis: ['civil', 383] },
  seizure: { label: 'حجز', basis: ['civil', 383] },
  filing: { label: 'طلب قبول الحق في تفليس أو توزيع', basis: ['civil', 383] },
  ack: { label: 'إقرار المدين بالحق (صريح أو ضمني)', basis: ['civil', 384] },
  judgment: { label: 'حكم بالدين حاز قوة الأمر المقضي', basis: ['civil', 385] },
};
export const LIMITATION_REMINDER_DAYS = [30, 7, 1, 0];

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
/** نفس اليوم بعد n شهر؛ ولو الشهر مفيهوش اليوم ده (29 فبراير مثلاً) → آخر يوم في الشهر */
export function addMonths(iso, n) {
  const [y, m, d] = iso.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1 + n, 1));
  const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
  t.setUTCDate(Math.min(d, last));
  return t.toISOString().slice(0, 10);
}
export function periodLabel(months) {
  if (months % 12 === 0) { const y = months / 12; return y === 1 ? 'سنة' : y === 2 ? 'سنتين' : `${y} ${y <= 10 ? 'سنين' : 'سنة'}`; }
  return months === 1 ? 'شهر' : months === 2 ? 'شهرين' : `${months} ${months <= 10 ? 'شهور' : 'شهر'}`;
}
const art = b => (b ? `م ${b[1]} ${b[0] === 'commerce' ? 'تجارة' : 'مدني'}` : '');

/**
 * سلسلة تقادم واحدة: بداية + مدة، والوقف بيزوّد، والانقطاع بيبدأ مدة جديدة.
 * بيرجع { state: 'running'|'pending', deadline, steps[], warnings[] }
 */
function chain({ start, months, type, deed, suspensions, interruptions, label }) {
  const steps = [];
  const warnings = [];
  let s = start;
  let m = months;
  steps.push(`${label}: ${s} — اليوم ده نفسه مش بيتحسب (م 380 مدني).`);
  let end = addMonths(s, m);
  steps.push(`+ ${periodLabel(m)} (${art(type.basis) || 'المدة اللي كتبتها'}) = ${end}.`);

  // الوقف: الأيام اللي فيها مانع جوه المدة بتتضاف لآخرها (بنكرر لحد ما الميعاد يثبت لأن التمديد ممكن يدخّل فترة وقف تانية)
  // الأيام المحسوبة = أيام كل فترة وقف اللي واقعة بعد البداية ولحد آخر يوم (بعد التمديد)
  const applySusp = () => {
    const base = addMonths(s, m);
    let total = 0;
    for (let guard = 0; guard < 50; guard++) {
      const cur = addDays(base, total);
      let t = 0;
      for (const p of suspensions) {
        const a = p.from > s ? p.from : addDays(s, 1);
        const b = p.to < cur ? p.to : cur;
        if (b >= a) t += daysBetween(a, b) + 1;
      }
      if (t === total) break;
      total = t;
    }
    end = addDays(base, total);
    return total;
  };

  const events = interruptions.slice().sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  let interrupted = false;
  let x = applySusp();
  if (x) steps.push(`+ ${x} يوم وقف (م 382 مدني) = ${end}.`);
  for (const e of events) {
    const k = INTERRUPTIONS[e.kind];
    // نفس يوم بداية المدة الجديدة مقبول (الحكم بيصدر في نفس يوم ما أثر الدعوى بينتهي)
    if (e.date < s || (e.date === s && !interrupted)) { warnings.push(`«${k.label}» بتاريخ ${e.date} قبل بداية المدة الحالية (${s}) — ما اتحسبش.`); continue; }
    if (e.date > end) { warnings.push(`«${k.label}» بتاريخ ${e.date} جه بعد ما التقادم اكتمل (${end}) — ما بيقطعش مدة خلصت.`); continue; }
    let from = e.date;
    if (k.lasting) {
      if (!e.end) {
        steps.push(`انقطع بـ «${k.label}» في ${e.date} (${art(k.basis)}) — والدعوى لسه شغالة، فالتقادم الجديد ما بدأش.`);
        return { state: 'pending', deadline: null, steps, warnings };
      }
      from = e.end;
    }
    let nm = m;
    let why = 'بنفس مدة التقادم الأول';
    if (e.kind === 'judgment') { nm = type.judgmentMonths || 180; why = type.judgmentMonths ? `${periodLabel(nm)} للأحكام النهائية (م 68 تجارة)` : '15 سنة لأن الدين اتحكم بيه (م 385/2 مدني)'; }
    else if (e.kind === 'ack' && type.oneYear && !deed) { nm = 180; why = '15 سنة لأن دين السنة اتقطع بإقرار المدين (م 385/2 مدني)'; }
    s = from; m = nm; interrupted = true;
    end = addMonths(s, m);
    steps.push(`انقطع بـ «${k.label}» في ${e.date} (${art(k.basis)})${k.lasting ? ` وانتهى أثره في ${e.end}` : ''} → تقادم جديد من ${s}، ${why} = ${end}.`);
    x = applySusp();
    if (x) steps.push(`+ ${x} يوم وقف = ${end}.`);
  }
  return { state: 'running', deadline: end, steps, warnings };
}

/**
 * @param {object} o
 *   type: id من LIMITATION_TYPES — months: للنوع manual
 *   startDate: بداية المدة — longDate: تاريخ بداية المدة الطويلة (للأنواع اللي ليها حد أقصى 15 سنة)
 *   deed: الحق اتحرر بيه سند (م 379/2) — للنوعين professional و one-year
 *   suspensions: [{ kind, from, to }] — interruptions: [{ kind, date, end? }]
 *   today
 * @returns {{ ok, error?, state, deadline, months, steps[], warnings[], basis, left, type }}
 */
export function computeLimitation(o = {}) {
  const type = limitationType(o.type);
  if (!type) return { ok: false, error: 'اختار نوع الحق' };
  let months = type.months;
  if (type.id === 'manual') {
    months = Math.floor(Number(o.months));
    if (!(months >= 1 && months <= 600)) return { ok: false, error: 'اكتب المدة بالشهور (من 1 لـ 600)' };
  }
  const deed = !!(type.deed && o.deed);
  if (deed) months = 180;
  if (!isISODate(o.startDate)) return { ok: false, error: 'اكتب تاريخ بداية المدة' };
  const longDate = type.long && o.longDate ? o.longDate : null;
  if (longDate && !isISODate(longDate)) return { ok: false, error: 'تاريخ بداية المدة الطويلة غلط' };

  const warnings = [];
  const suspensions = [];
  for (const p of (o.suspensions || []).slice(0, 20)) {
    const k = SUSPENSIONS[p?.kind];
    if (!k || !isISODate(p.from) || !isISODate(p.to)) return { ok: false, error: 'فترة وقف ناقصة: اختار السبب واكتب من وإلى' };
    if (p.to < p.from) return { ok: false, error: `فترة الوقف ${p.from} ← ${p.to}: «إلى» قبل «من»` };
    const ignored = k.overFiveYears && months <= 60;
    if (ignored) warnings.push(`«${k.label}» ما بيوقفش تقادم مدته 5 سنين أو أقل (م 382/2 مدني) — ما اتحسبش.`);
    suspensions.push({ ...p, ignored });
  }
  // فترات الوقف المتداخلة بتتدمج عشان اليوم الواحد ما يتحسبش مرتين
  const merged = [];
  for (const p of suspensions.filter(p => !p.ignored).sort((x, y) => (x.from < y.from ? -1 : 1))) {
    const last = merged[merged.length - 1];
    if (last && p.from <= addDays(last.to, 1)) { if (p.to > last.to) last.to = p.to; }
    else merged.push({ from: p.from, to: p.to });
  }
  const interruptions = [];
  for (const e of (o.interruptions || []).slice(0, 20)) {
    const k = INTERRUPTIONS[e?.kind];
    if (!k || !isISODate(e.date)) return { ok: false, error: 'سبب انقطاع ناقص: اختار السبب واكتب التاريخ' };
    if (e.end && !isISODate(e.end)) return { ok: false, error: 'تاريخ انتهاء الدعوى غلط' };
    if (e.end && e.end < e.date) return { ok: false, error: 'تاريخ انتهاء الدعوى قبل رفعها' };
    interruptions.push({ kind: e.kind, date: e.date, end: k.lasting ? (e.end || null) : null });
  }

  const short = chain({ start: o.startDate, months, type, deed, suspensions: merged, interruptions, label: `بداية المدة (${type.start})` });
  let main = short;
  let which = null;
  if (longDate) {
    const long = chain({ start: longDate, months: type.long.months, type, deed: false, suspensions: merged, interruptions, label: `بداية المدة الطويلة (${type.long.label})` });
    // الحق بيسقط بأقرب المدتين
    if (long.state === 'running' && (short.state === 'pending' || long.deadline < short.deadline)) { main = long; which = 'long'; }
    else which = 'short';
    main = { ...main, steps: [...short.steps, '—', ...long.steps, `الحق بيسقط بأقرب المدتين: ${which === 'long' ? 'الـ 15 سنة' : `الـ ${periodLabel(months)}`}.`],
      warnings: [...new Set([...short.warnings, ...long.warnings])] };
  }
  warnings.push(...main.warnings);
  if (deed) warnings.push('اتحسبت 15 سنة لأن الحق اتحرر بيه سند (م 379/2 مدني).');
  if (type.id === 'cheque-recourse') warnings.push('المدة سنة حسب م 531/1 تجارة بعد تعديلها بالقانون 156 لسنة 2004. نص المادة في مكتبة البرنامج لسه بالصياغة القديمة (ستة أشهر) — راجع النص الساري قبل ما تعتمد على الميعاد.');
  if (type.id === 'one-year') warnings.push('اللي بيتمسك بتقادم السنة لازم يحلف إنه أدّى الدين فعلاً، والقاضي بيوجّه اليمين من نفسه (م 378/2 مدني).');
  if (type.id === 'tort') warnings.push('لو التعويض ناشئ عن جريمة والدعوى الجنائية لسه ما سقطتش، دعوى التعويض مش بتسقط إلا بسقوطها (م 172/2 مدني) — والحاسبة مش بتحسب الحالة دي.');
  if (type.id === 'voidable') warnings.push('حد الـ 15 سنة من تمام العقد للغلط والتدليس والإكراه بس — في نقص الأهلية سيب التاريخ الطويل فاضي (م 140 مدني).');
  if (type.id === 'sale-defect') warnings.push('البائع ما يقدرش يتمسك بالسنة لو ثبت إنه تعمّد إخفاء العيب غشاً (م 452/2 مدني).');
  if (type.id === 'labor') warnings.push('المدة من م 698 مدني. راجعنا نص قانون العمل الجديد 14 لسنة 2025 (من نسخة منشورة مش من الجريدة الرسمية) وما لقيناش فيه نص تقادم خاص — بس القانون ده لسه مش في مكتبة البرنامج، فراجع لو الحق ليه مدة خاصة.');
  if (type.id === 'taxes') warnings.push('القوانين الضريبية الخاصة ليها مدد ونصوص مختلفة (م 377/3 مدني) — راجع القانون الخاص بالضريبة.');
  if (type.id === 'carriage') warnings.push('اللي صدر منه أو من تابعيه غش أو خطأ جسيم ما يقدرش يتمسك بالتقادم ده (م 254 تجارة).');
  if (type.id === 'periodic') warnings.push('كل قسط أو أجرة ليها مدتها من يوم استحقاقها — احسب كل قسط لوحده.');
  if (type.id === 'manual') warnings.push('المدة مكتوبة يدوي — اتأكد من النص اللي بتطبقه.');
  if (interruptions.some(e => e.kind === 'claim')) warnings.push('لو الدعوى اللي قطعت التقادم اترفضت أو اتلغت إجراءاتها، راجع هل أثر الانقطاع لسه قايم.');
  warnings.push('لو آخر يوم جه عطلة ما تعتمدش إن المدة هتتمد — ارفع أو اتخذ الإجراء قبله.');
  warnings.push('المحكمة ما بتقضيش بالتقادم من نفسها — لازم المدين أو صاحب مصلحة يتمسك بيه (م 387 مدني).');

  const left = main.deadline && isISODate(o.today) ? daysBetween(o.today, main.deadline) : null;
  return {
    ok: true, type: type.id, months, state: main.state, deadline: main.deadline, which,
    steps: main.steps, warnings: [...new Set(warnings)], basis: type.basis, left,
  };
}

/** «فاضل كام» بالعربي */
export function limitationLeftLabel(state, left) {
  if (state === 'pending') return 'واقف — الدعوى شغالة';
  if (left == null) return '';
  if (left < 0) return 'التقادم اكتمل';
  if (left === 0) return 'النهارده آخر يوم';
  if (left === 1) return 'بكرة آخر يوم';
  if (left <= 60) return `فاضل ${left} يوم`;
  const mo = Math.floor(left / 30.44);
  return `فاضل حوالي ${periodLabel(mo < 24 ? mo : Math.floor(left / 365.25) * 12)}`;
}

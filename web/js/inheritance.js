// web/js/inheritance.js — حاسبة المواريث حسب قانون المواريث المصري 77 لسنة 1943
// محرك حساب خالص (من غير DOM ولا API): بيتستخدم في الصفحة العامة وفي الاختبارات.
// استرشادي: مش فتوى ولا إعلام وراثة. مش بيحسب ذوي الأرحام ولا الوصية الواجبة ولا الحمل ولا الخنثى.

// ---------- كسور ----------
const gcd = (a, b) => { a = Math.abs(a); b = Math.abs(b); while (b) [a, b] = [b, a % b]; return a || 1; };
const lcm = (a, b) => (a / gcd(a, b)) * b;
export function F(n, d = 1) {
  if (d < 0) { n = -n; d = -d; }
  const g = gcd(n, d);
  return { n: n / g, d: d / g };
}
const add = (a, b) => F(a.n * b.d + b.n * a.d, a.d * b.d);
const sub = (a, b) => F(a.n * b.d - b.n * a.d, a.d * b.d);
const mul = (a, b) => F(a.n * b.n, a.d * b.d);
const div = (a, b) => F(a.n * b.d, a.d * b.n);
const cmp = (a, b) => a.n * b.d - b.n * a.d;
const ZERO = F(0), ONE = F(1);
export const fracText = (f) => (f.n === 0 ? '0' : f.d === 1 ? String(f.n) : `${f.n}/${f.d}`);

// ---------- الورثة ----------
// key, label, max (لو 1 يبقى نعم/لا), sex, law (مادة السند)
export const HEIRS = [
  { key: 'husband',        label: 'الزوج',                    max: 1,  sex: 'm' },
  { key: 'wives',          label: 'الزوجة / الزوجات',          max: 4,  sex: 'f' },
  { key: 'father',         label: 'الأب',                     max: 1,  sex: 'm' },
  { key: 'mother',         label: 'الأم',                     max: 1,  sex: 'f' },
  { key: 'grandfather',    label: 'الجد (أبو الأب)',           max: 1,  sex: 'm' },
  { key: 'gmMother',       label: 'الجدة (أم الأم)',           max: 1,  sex: 'f' },
  { key: 'gmFather',       label: 'الجدة (أم الأب)',           max: 1,  sex: 'f' },
  { key: 'sons',           label: 'الأبناء',                   max: 30, sex: 'm' },
  { key: 'daughters',      label: 'البنات',                    max: 30, sex: 'f' },
  { key: 'sonsSons',       label: 'أبناء الابن',               max: 30, sex: 'm' },
  { key: 'sonsDaughters',  label: 'بنات الابن',                max: 30, sex: 'f' },
  { key: 'fullBrothers',   label: 'الإخوة الأشقاء',            max: 30, sex: 'm' },
  { key: 'fullSisters',    label: 'الأخوات الشقيقات',          max: 30, sex: 'f' },
  { key: 'patBrothers',    label: 'الإخوة لأب',               max: 30, sex: 'm' },
  { key: 'patSisters',     label: 'الأخوات لأب',              max: 30, sex: 'f' },
  { key: 'uterine',        label: 'الإخوة والأخوات لأم',        max: 30, sex: 'x' },
  { key: 'fullNephews',    label: 'أبناء الأخ الشقيق',         max: 30, sex: 'm' },
  { key: 'patNephews',     label: 'أبناء الأخ لأب',            max: 30, sex: 'm' },
  { key: 'fullUncles',     label: 'الأعمام الأشقاء',           max: 30, sex: 'm' },
  { key: 'patUncles',      label: 'الأعمام لأب',              max: 30, sex: 'm' },
  { key: 'fullCousins',    label: 'أبناء العم الشقيق',         max: 30, sex: 'm' },
  { key: 'patCousins',     label: 'أبناء العم لأب',            max: 30, sex: 'm' },
];
const LABEL = Object.fromEntries(HEIRS.map(h => [h.key, h.label]));
export const LAW_NAME = 'قانون المواريث رقم 77 لسنة 1943';

function clean(input) {
  const c = {};
  for (const h of HEIRS) {
    let v = Math.floor(Number(input?.[h.key]) || 0);
    if (v < 0) v = 0;
    if (v > h.max) v = h.max;
    c[h.key] = v;
  }
  return c;
}

// ---------- الحساب ----------
// input: أعداد الورثة. estate: صافي التركة (بعد التجهيز والديون والوصية — م 4)، اختياري.
export function computeInheritance(input, { estate = 0, deceasedSex = '' } = {}) {
  const h = clean(input);
  const errors = [], warnings = [];
  if (h.husband && h.wives) errors.push('مينفعش يكون فيه زوج وزوجة في نفس المسألة.');
  if (deceasedSex === 'm' && h.husband) errors.push('المتوفى راجل، فمينفعش يكون له زوج.');
  if (deceasedSex === 'f' && h.wives) errors.push('المتوفاة ست، فمينفعش يكون لها زوجة.');
  if (errors.length) return { ok: false, errors, warnings, rows: [] };

  const rows = {};       // key → { share, how, basis, blockedBy }
  const blocked = {};    // key → سبب الحجب
  const block = (k, by, basis) => { if (h[k]) blocked[k] = { by, basis }; };

  const femDesc = h.daughters + h.sonsDaughters;          // يتعدّل بعد حجب بنات الابن
  const maleDesc = h.sons + h.sonsSons;
  const siblingsAll = h.fullBrothers + h.fullSisters + h.patBrothers + h.patSisters + h.uterine;

  // ---- الحجب (م 23–29) ----
  if (h.father) block('grandfather', 'الأب', 'م 17، 18');
  if (h.mother) { block('gmMother', 'الأم', 'م 25'); block('gmFather', 'الأم', 'م 25'); }
  if (h.father) block('gmFather', 'الأب', 'م 25');
  if (h.sons) { block('sonsSons', 'الابن', 'م 18'); block('sonsDaughters', 'الابن', 'م 27'); }
  if (!h.sons && !h.sonsSons && h.daughters >= 2) block('sonsDaughters', 'البنتين فأكثر', 'م 27');
  const sdActive = h.sonsDaughters && !blocked.sonsDaughters;
  const femDescActive = h.daughters + (sdActive ? h.sonsDaughters : 0);
  const hasChild = maleDesc + femDesc > 0;
  const gfActive = h.grandfather && !blocked.grandfather;

  if (h.father || gfActive || hasChild) block('uterine', h.father ? 'الأب' : gfActive ? 'الجد' : 'الفرع الوارث', 'م 26');
  const sibBlocker = h.father ? 'الأب' : h.sons ? 'الابن' : h.sonsSons ? 'ابن الابن' : '';
  if (sibBlocker) {
    for (const k of ['fullBrothers', 'fullSisters', 'patBrothers', 'patSisters']) block(k, sibBlocker, 'م 28، 29');
  }
  const fullSisterAsaba = h.fullSisters && !blocked.fullSisters && !h.fullBrothers && femDescActive > 0 && !gfActive;
  if (h.fullBrothers && !blocked.fullBrothers) { block('patBrothers', 'الأخ الشقيق', 'م 18'); block('patSisters', 'الأخ الشقيق', 'م 29'); }
  if (fullSisterAsaba) { block('patBrothers', 'الأخت الشقيقة (عصبة مع البنت)', 'م 20'); block('patSisters', 'الأخت الشقيقة (عصبة مع البنت)', 'م 29'); }
  if (h.fullSisters >= 2 && !blocked.fullSisters && !h.fullBrothers && !h.patBrothers && !gfActive) block('patSisters', 'الشقيقتين فأكثر', 'م 29');

  // العصبات البعيدة: يحجبهم أي عاصب أقرب (م 17، 18)
  const closer = [
    ['sons', 'الابن'], ['sonsSons', 'ابن الابن'], ['father', 'الأب'], ['grandfather', 'الجد'],
    ['fullBrothers', 'الأخ الشقيق'], ['patBrothers', 'الأخ لأب'],
  ];
  const far = ['fullNephews', 'patNephews', 'fullUncles', 'patUncles', 'fullCousins', 'patCousins'];
  const farLabel = { fullNephews: 'ابن الأخ الشقيق', patNephews: 'ابن الأخ لأب', fullUncles: 'العم الشقيق', patUncles: 'العم لأب', fullCousins: 'ابن العم الشقيق', patCousins: 'ابن العم لأب' };
  const activeAsabaSister = () => {
    if (fullSisterAsaba) return 'الأخت الشقيقة (عصبة مع البنت)';
    if (h.patSisters && !blocked.patSisters && !h.patBrothers && femDescActive > 0 && !gfActive) return 'الأخت لأب (عصبة مع البنت)';
    return '';
  };
  for (let i = 0; i < far.length; i++) {
    const k = far[i];
    if (!h[k]) continue;
    let by = '';
    for (const [ck, cl] of closer) if (h[ck] && !blocked[ck]) { by = cl; break; }
    if (!by) by = activeAsabaSister();
    if (!by) for (let j = 0; j < i; j++) if (h[far[j]]) { by = farLabel[far[j]]; break; }
    if (by) block(k, by, 'م 17، 18، 20');
  }
  const on = (k) => h[k] > 0 && !blocked[k];

  // ---- الفروض (م 9–14) ----
  const fixed = {};   // key → كسر من التركة
  const how = {};
  const basis = {};
  if (on('husband')) { fixed.husband = hasChild ? F(1, 4) : F(1, 2); how.husband = hasChild ? 'الربع فرضاً لوجود الفرع الوارث' : 'النصف فرضاً لعدم وجود فرع وارث'; basis.husband = 'م 11'; }
  if (on('wives')) { fixed.wives = hasChild ? F(1, 8) : F(1, 4); how.wives = (hasChild ? 'الثمن' : 'الربع') + ' فرضاً' + (h.wives > 1 ? ' يتقسم بينهم بالتساوي' : ''); basis.wives = 'م 11'; }

  const spouse = on('husband') || on('wives');
  // الأب: السدس مع الفرع الوارث؛ والباقي تعصيباً مع الفرع المؤنث أو من غير فرع (م 9، 21)
  if (on('father') && hasChild) { fixed.father = F(1, 6); how.father = maleDesc ? 'السدس فرضاً لوجود الفرع الوارث المذكر' : 'السدس فرضاً + الباقي تعصيباً'; basis.father = maleDesc ? 'م 9' : 'م 9، 21'; }
  // الجد مع الفرع الوارث بنفس حكم الأب
  const sibsWithGf = gfActive && (on('fullBrothers') || on('fullSisters') || on('patBrothers') || on('patSisters'));
  if (gfActive && hasChild && !sibsWithGf) { fixed.grandfather = F(1, 6); how.grandfather = maleDesc ? 'السدس فرضاً لوجود الفرع الوارث المذكر' : 'السدس فرضاً + الباقي تعصيباً'; basis.grandfather = maleDesc ? 'م 9' : 'م 9، 21'; }

  // الأم (م 14) + العُمَريتين
  const onlySpouseFatherMother = () => {
    const act = HEIRS.filter(x => on(x.key)).map(x => x.key).sort().join(',');
    return act === ['father', 'mother', on('husband') ? 'husband' : 'wives'].sort().join(',');
  };
  let umariyya = false;
  if (on('mother')) {
    if (hasChild || siblingsAll >= 2) { fixed.mother = F(1, 6); how.mother = hasChild ? 'السدس فرضاً لوجود الفرع الوارث' : 'السدس فرضاً لوجود اتنين أو أكتر من الإخوة'; }
    else if (spouse && on('father') && onlySpouseFatherMother()) { umariyya = true; how.mother = 'ثلث الباقي بعد فرض الزوج/الزوجة (العُمَرية)'; }
    else { fixed.mother = F(1, 3); how.mother = 'الثلث فرضاً'; }
    basis.mother = 'م 14';
  }
  if (umariyya) fixed.mother = mul(F(1, 3), sub(ONE, fixed.husband || fixed.wives));

  // الجدات: السدس بينهم بالتساوي (م 14)
  const gms = ['gmMother', 'gmFather'].filter(on);
  if (gms.length) { const each = div(F(1, 6), F(gms.length)); for (const k of gms) { fixed[k] = each; how[k] = gms.length > 1 ? 'السدس يتقسم بين الجدتين' : 'السدس فرضاً'; basis[k] = 'م 14'; } }

  // البنات (م 12)
  if (on('daughters') && !h.sons) { fixed.daughters = h.daughters === 1 ? F(1, 2) : F(2, 3); how.daughters = h.daughters === 1 ? 'النصف فرضاً' : 'الثلثين فرضاً بالتساوي'; basis.daughters = 'م 12'; }
  // بنات الابن (م 12، 19، 27)
  if (on('sonsDaughters') && !h.sonsSons) {
    if (h.daughters === 0) { fixed.sonsDaughters = h.sonsDaughters === 1 ? F(1, 2) : F(2, 3); how.sonsDaughters = h.sonsDaughters === 1 ? 'النصف فرضاً' : 'الثلثين فرضاً'; }
    else { fixed.sonsDaughters = F(1, 6); how.sonsDaughters = 'السدس تكملة للثلثين مع البنت'; }
    basis.sonsDaughters = 'م 12';
  }

  // أولاد الأم (م 10)
  if (on('uterine')) { fixed.uterine = h.uterine === 1 ? F(1, 6) : F(1, 3); how.uterine = h.uterine === 1 ? 'السدس فرضاً' : 'الثلث بينهم بالتساوي (الذكر زي الأنثى)'; basis.uterine = 'م 10'; }

  // الأخوات الشقيقات ولأب كأصحاب فروض (م 13) — لو مش عصبة
  const sistersAsFard = !gfActive || !(on('fullBrothers') || on('patBrothers') || femDescActive > 0);
  if (on('fullSisters') && !h.fullBrothers && femDescActive === 0 && sistersAsFard) {
    fixed.fullSisters = h.fullSisters === 1 ? F(1, 2) : F(2, 3); how.fullSisters = h.fullSisters === 1 ? 'النصف فرضاً' : 'الثلثين فرضاً'; basis.fullSisters = 'م 13';
  }
  if (on('patSisters') && !h.patBrothers && femDescActive === 0 && sistersAsFard && !(gfActive && on('fullBrothers'))) {
    if (!on('fullSisters')) { fixed.patSisters = h.patSisters === 1 ? F(1, 2) : F(2, 3); how.patSisters = h.patSisters === 1 ? 'النصف فرضاً' : 'الثلثين فرضاً'; }
    else if (h.fullSisters === 1) { fixed.patSisters = F(1, 6); how.patSisters = 'السدس تكملة للثلثين مع الشقيقة'; }
    basis.patSisters = 'م 13';
  }

  // ---- المشتركة (م 10 فقرة 2) ----
  let mushtaraka = false;
  const sumFixed = () => Object.values(fixed).reduce(add, ZERO);
  if (on('uterine') && h.uterine >= 2 && on('fullBrothers') && !gfActive && cmp(sumFixed(), ONE) >= 0) {
    mushtaraka = true;
    const heads = h.uterine + h.fullBrothers + h.fullSisters;
    const third = fixed.uterine;
    fixed.uterine = mul(third, F(h.uterine, heads));
    fixed.fullBrothers = mul(third, F(h.fullBrothers, heads));
    if (h.fullSisters) fixed.fullSisters = mul(third, F(h.fullSisters, heads));
    for (const k of ['uterine', 'fullBrothers', 'fullSisters']) if (fixed[k]) { how[k] = 'شركاء في الثلث مع أولاد الأم بالتساوي (المسألة المشتركة)'; basis[k] = 'م 10'; }
  }

  // الجد مع الإخوة: لو الباقي بعد الفروض أقل من السدس ياخد السدس فرضاً (م 22) — قبل العول
  if (gfActive && sibsWithGf && cmp(sub(ONE, sumFixed()), F(1, 6)) < 0) {
    fixed.grandfather = F(1, 6); how.grandfather = 'السدس فرضاً (الباقي بعد الفروض كان أقل من السدس)'; basis.grandfather = 'م 22';
  }

  // ---- العول (م 15) ----
  let total = sumFixed();
  let awl = false;
  if (cmp(total, ONE) > 0) {
    awl = true;
    for (const k of Object.keys(fixed)) fixed[k] = div(fixed[k], total);
    total = ONE;
  }
  let rest = sub(ONE, total);

  // ---- التعصيب (م 16–22) ----
  const asaba = {};  // key → كسر
  const split2 = (males, mk, fems, fk, amount, txt, bs) => {
    const units = males * 2 + fems;
    if (!units || amount.n <= 0) return;
    if (males) { asaba[mk] = mul(amount, F(males * 2, units)); how[mk] = (how[mk] ? how[mk] + ' + ' : '') + txt; basis[mk] = bs; }
    if (fems) { asaba[fk] = mul(amount, F(fems, units)); how[fk] = txt; basis[fk] = bs; }
  };
  let gfNote = '';
  if (rest.n > 0 && !mushtaraka) {
    if (h.sons) split2(h.sons, 'sons', h.daughters, 'daughters', rest, 'الباقي تعصيباً للذكر مثل حظ الأنثيين', 'م 17، 19');
    else if (on('sonsSons')) split2(h.sonsSons, 'sonsSons', on('sonsDaughters') ? h.sonsDaughters : 0, 'sonsDaughters', rest, 'الباقي تعصيباً للذكر مثل حظ الأنثيين', 'م 17، 19');
    else if (on('father')) { asaba.father = rest; how.father = fixed.father ? 'السدس فرضاً + الباقي تعصيباً' : 'الباقي تعصيباً'; basis.father = fixed.father ? 'م 9، 21' : 'م 17'; }
    else if (gfActive && sibsWithGf && !fixed.grandfather) {
      // الجد مع الإخوة (م 22)
      const fb = on('fullBrothers') ? h.fullBrothers : 0, fs = on('fullSisters') ? h.fullSisters : 0;
      const pb = on('patBrothers') ? h.patBrothers : 0, ps = on('patSisters') ? h.patSisters : 0;
      const muqasama = fb + pb > 0 || femDescActive > 0;
      const sixth = F(1, 6);
      if (muqasama) {
        // يقاسم كأخ: الجد بنصيب ذكر
        const useFull = fb + fs > 0;
        const males = useFull ? fb : pb, fems = useFull ? fs : ps;
        if (useFull) { block('patBrothers', 'الأخ الشقيق/الشقيقة مع الجد', 'م 22'); block('patSisters', 'الأخ الشقيق/الشقيقة مع الجد', 'م 22'); }
        let gfShare = mul(rest, F(2, (males + 1) * 2 + fems));
        if (cmp(rest, sixth) >= 0) {
          if (cmp(gfShare, sixth) < 0) { gfShare = sixth; gfNote = 'المقاسمة كانت هتنقّص الجد عن السدس، فأخد السدس فرضاً'; }
          asaba.grandfather = gfShare; how.grandfather = gfNote || 'بيقاسم الإخوة كأنه أخ'; basis.grandfather = 'م 22';
          const left = sub(rest, gfShare);
          split2(males, useFull ? 'fullBrothers' : 'patBrothers', fems, useFull ? 'fullSisters' : 'patSisters', left, 'الباقي مع الجد للذكر مثل حظ الأنثيين', 'م 19، 22');
        }
      } else {
        // أخوات بفرضهن والجد ياخد الباقي تعصيباً، بحد أدنى السدس
        if (cmp(rest, sixth) >= 0) { asaba.grandfather = rest; how.grandfather = 'الباقي تعصيباً بعد فروض الأخوات'; basis.grandfather = 'م 22'; }
      }
      warnings.push('مسائل الجد مع الإخوة فيها تفاصيل كتير (م 22)؛ راجع التقسيم قبل الاعتماد عليه.');
    }
    else if (gfActive) { asaba.grandfather = rest; how.grandfather = fixed.grandfather ? 'السدس فرضاً + الباقي تعصيباً' : 'الباقي تعصيباً'; basis.grandfather = fixed.grandfather ? 'م 9، 21' : 'م 17'; }
    else if (on('fullBrothers')) split2(h.fullBrothers, 'fullBrothers', on('fullSisters') ? h.fullSisters : 0, 'fullSisters', rest, 'الباقي تعصيباً للذكر مثل حظ الأنثيين', 'م 17، 19');
    else if (fullSisterAsaba) { asaba.fullSisters = rest; how.fullSisters = 'الباقي تعصيباً مع البنت (عصبة مع الغير)'; basis.fullSisters = 'م 20'; }
    else if (on('patBrothers')) split2(h.patBrothers, 'patBrothers', on('patSisters') ? h.patSisters : 0, 'patSisters', rest, 'الباقي تعصيباً للذكر مثل حظ الأنثيين', 'م 17، 19');
    else if (on('patSisters') && femDescActive > 0) { asaba.patSisters = rest; how.patSisters = 'الباقي تعصيباً مع البنت (عصبة مع الغير)'; basis.patSisters = 'م 20'; }
    else {
      const k = far.find(on);
      if (k) { asaba[k] = rest; how[k] = 'الباقي تعصيباً'; basis[k] = 'م 17، 18'; }
    }
  }
  const asabaTotal = Object.values(asaba).reduce(add, ZERO);
  rest = sub(sub(ONE, Object.values(fixed).reduce(add, ZERO)), asabaTotal);

  // ---- الرد (م 30) ----
  let radd = false, treasury = false;
  if (rest.n > 0) {
    const spouseKey = on('husband') ? 'husband' : on('wives') ? 'wives' : '';
    const raddKeys = Object.keys(fixed).filter(k => k !== spouseKey);
    if (raddKeys.length) {
      radd = true;
      const base = raddKeys.reduce((s, k) => add(s, fixed[k]), ZERO);
      for (const k of raddKeys) { fixed[k] = add(fixed[k], mul(rest, div(fixed[k], base))); how[k] += ' + الرد'; basis[k] = basis[k] + '، 30'; }
    } else if (spouseKey) {
      radd = true;
      fixed[spouseKey] = add(fixed[spouseKey], rest); how[spouseKey] += ' + الرد (مفيش عصبة ولا أصحاب فروض نسبية)';
      basis[spouseKey] += '، 30';
      warnings.push('الرد على الزوج/الزوجة بيكون بس لو مفيش ذوي أرحام (زي ولاد البنت أو الخال أو العمة). الحاسبة مش بتحسب ذوي الأرحام — لو موجودين، الباقي ليهم (م 30، 31).');
    } else {
      treasury = true;
      warnings.push('مفيش ورثة من المدخلين. لو فيه ذوي أرحام فالتركة ليهم (م 31)، وإلا تؤول للخزانة العامة (م 4).');
    }
  }

  // ---- النتيجة ----
  const keys = HEIRS.map(x => x.key).filter(k => h[k] > 0);
  let base = 1;
  const shares = {};
  for (const k of keys) {
    const s = add(fixed[k] || ZERO, asaba[k] || ZERO);
    shares[k] = s;
    if (s.n > 0) base = lcm(base, s.d);
  }
  // أصل المسألة بعد التصحيح: كل وارث ياخد عدد صحيح من الأسهم
  let corrected = base;
  for (const k of keys) if (shares[k].n) corrected = lcm(corrected, F(shares[k].n, shares[k].d * h[k]).d);
  const est = Math.max(0, Number(estate) || 0);
  const out = keys.map(k => {
    const s = shares[k];
    const b = blocked[k];
    const total = s.n ? (s.n * corrected) / s.d : 0;
    const amount = est ? (est * s.n) / s.d : 0;
    return {
      key: k, label: LABEL[k], count: h[k],
      share: s, shareText: fracText(s), percent: s.n ? Math.round((s.n / s.d) * 10000) / 100 : 0,
      sihaam: total, perPerson: h[k] ? F(s.n, s.d * h[k]) : ZERO,
      amount: Math.round(amount * 100) / 100,
      amountEach: h[k] ? Math.round((amount / h[k]) * 100) / 100 : 0,
      blocked: !!b, blockedBy: b?.by || '', how: b ? `محجوب ب${b.by}` : (how[k] || ''),
      basis: b ? b.basis : (basis[k] || ''),
    };
  });
  if (!keys.length) return { ok: false, errors: ['اختار وارث واحد على الأقل.'], warnings: [], rows: [] };
  const check = out.reduce((s, r) => add(s, r.share), ZERO);
  return {
    ok: true, errors: [], warnings, rows: out,
    base, corrected, awl, radd, umariyya, mushtaraka, treasury,
    total: check, estate: est,
  };
}

export const DISCLAIMER = 'نتيجة استرشادية محسوبة حسب ' + LAW_NAME + '، مش فتوى ولا إعلام وراثة. ' +
  'مش بتحسب ذوي الأرحام ولا الوصية الواجبة (قانون الوصية 71 لسنة 1946) ولا الحمل ولا الخنثى. ' +
  'لازم تراجعها مع محامي قبل أي إجراء.';

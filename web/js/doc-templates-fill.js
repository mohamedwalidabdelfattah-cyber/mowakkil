// web/js/doc-templates-fill.js
// تعبئة نص الصيغة بالقيم + البحث العربي المتسامح — من غير DOM، عشان تتختبر أوتوماتيك.
export const DOTS = '................';
// بحث عربي متسامح: أ/إ/آ = ا، ة = ه، ى = ي، من غير تشكيل
export const normAr = s => String(s || '').replace(/[\u064B-\u0652\u0640]/g, '')
  .replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').toLowerCase();

// كل كلمة في البحث لازم تبان في النص، ولو مش لاقيها بنشيل حروف الجر/التعريف من أولها
// («بدين» ← «دين»، «بالإيجار» ← «ايجار»، «للضرر» ← «ضرر»). الكلام متطبع بـ normAr قبلها.
const PREFIXES = ['وبال', 'بال', 'وال', 'لل', 'ال', 'و', 'ب', 'ل', 'ف'];
export function matchWords(hay, words) {
  return words.every(w => hay.includes(w) ||
    PREFIXES.some(p => w.startsWith(p) && w.length - p.length >= 2 && hay.includes(w.slice(p.length))));
}

const fmtDate = (v, withHijri = false) => {
  const m = String(v || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return String(v || '');
  const greg = `${+m[3]}/${+m[2]}/${m[1]}`;
  if (!withHijri) return greg;
  // القوالب السعودية: ميلادي + هجري (تقويم أم القرى)
  try {
    const h = new Intl.DateTimeFormat('ar-SA-u-ca-islamic-umalqura-nu-latn', { day: 'numeric', month: 'long', year: 'numeric' })
      .format(new Date(`${m[1]}-${m[2]}-${m[3]}T12:00:00`));
    return `${greg}م الموافق ${h}`;
  } catch { return greg + 'م'; }
};

/** بيملى نص القالب بالقيم — الفاضي بيبقى نقط للكتابة بخط اليد */
export function fillTemplate(tpl, values) {
  const byKey = Object.fromEntries(tpl.fields.map(f => [f.k, f]));
  const sa = String(tpl.id || '').startsWith('sa-');
  const GONE = '\u0000'; // خانة اختيارية فاضية — بتتشال، ولو كانت لوحدها بعد عنوان («المستندات: ») السطر كله بيتشال
  return tpl.body.replace(/\{\{(\w+)\}\}/g, (_, k) => {
    let v = String(values[k] ?? '').trim();
    if (!v) return byKey[k]?.optional ? GONE : DOTS;
    if (byKey[k]?.type === 'date') v = fmtDate(v, sa);
    if (byKey[k]?.type === 'number' && /^\d+(\.\d+)?$/.test(v)) v = Number(v).toLocaleString('en-US');
    return v;
  }).replace(/^[^\n:]{1,40}:[ \t]*\u0000[ \t]*$/gm, '').replace(/\u0000/g, '').replace(/\n{3,}/g, '\n\n');
}

// اسم المحامي للموطن المختار من اسم المكتب: «مكتب الأستاذ/ محمد علي للمحاماة» ← «محمد علي»
// (الصيغ بتكتب «مكتب الأستاذ/ ... المحامي» حواليه، فمن غير كده الكلام بيتكرر)
export const lawyerFromOffice = (name) => {
  const n = String(name || '').trim()
    .replace(/^مكتب\s+/, '').replace(/^(الأستاذ|الاستاذ|أ\.)\s*\/?\s*/, '').replace(/^(المحامي|المستشار)\s*\/?\s*/, '')
    .replace(/\s+(للمحاماة|المحامي|المحامى)(\s+والاستشارات\s+القانونية)?$/, '').trim();
  return n || String(name || '').trim();
};

// ============================================================ السيد/السيدة
// الصيغ مكتوبة «السيد/ {{p1_name}}… ومهنته… والمقيم في…». لو الطرف ست بنحوّل السطر بتاعه بس.
const FEMALE_ROLE = /(المدعية|الطالبة|الحاضنة|المنذرة|المنذر إليها|الزوجة|المطلقة|الأرملة|الأم|المستأنفة|المستأنف ضدها|الشاكية|المجني عليها|المتهمة|الموكلة|الطاعنة|المطعون ضدها|المعترضة|المؤجرة|المستأجرة|البائعة|المشترية|العاملة|الموظفة)/;

/** الأطراف اللي ليها «السيد/ {{pX_name}}» في الصيغة، والافتراضي ست ولا راجل من اسم الخانة */
export function honorificParties(tpl) {
  const out = [];
  for (const f of tpl.fields || []) {
    const m = /^(p\d)_name$/.exec(f.k);
    if (!m || !String(tpl.body || '').includes(`السيد/ {{${f.k}}}`)) continue;
    const label = String(f.label || '').replace(/^اسم\s*/, '');
    // «الطالب/الطالبة» أو «المدعي/المدعية»: الاختيار للمحامي، والافتراضي السيد/
    const female = label.replace(/\(.*?\)/g, '').split('/').every(part => FEMALE_ROLE.test(part)) || /^(المدعية|المدعى عليها|المعترضة|الطالبة)\s*\(/.test(label);
    out.push({ p: m[1], label, female });
  }
  return out;
}

/** نسخة من الصيغة بـ «السيدة/… ومهنتها… والمقيمة في…» للأطراف اللي في female */
export function genderize(tpl, female = {}) {
  const ps = Object.keys(female).filter(p => female[p]);
  if (!ps.length) return tpl;
  const body = String(tpl.body || '').split('\n').map(line => {
    for (const p of ps) {
      if (!line.includes(`السيد/ {{${p}_name}}`)) continue;
      line = line.split(`السيد/ {{${p}_name}}`).join(`السيدة/ {{${p}_name}}`)
        .split(`ومهنته {{${p}_job}}`).join(`ومهنتها {{${p}_job}}`)
        .split(`والمقيم في {{${p}_address}}`).join(`والمقيمة في {{${p}_address}}`)
        .split('، ومحله المختار').join('، ومحلها المختار');
    }
    return line;
  }).join('\n');
  return { ...tpl, body };
}

// web/js/id-parse.js — قراءة نص البطاقة الشخصية المصرية (بعد OCR على الجهاز) والتأكد من الرقم القومي.
// منطق صافي من غير DOM ولا شبكة — بيتختبر في tests/id-parse.test.js

// أكواد المحافظات في الرقم القومي (الخانة 8 و9)
export const GOVERNORATES = {
  '01': 'القاهرة', '02': 'الإسكندرية', '03': 'بورسعيد', '04': 'السويس', '11': 'دمياط', '12': 'الدقهلية',
  '13': 'الشرقية', '14': 'القليوبية', '15': 'كفر الشيخ', '16': 'الغربية', '17': 'المنوفية', '18': 'البحيرة',
  '19': 'الإسماعيلية', '21': 'الجيزة', '22': 'بني سويف', '23': 'الفيوم', '24': 'المنيا', '25': 'أسيوط',
  '26': 'سوهاج', '27': 'قنا', '28': 'أسوان', '29': 'الأقصر', '31': 'البحر الأحمر', '32': 'الوادي الجديد',
  '33': 'مطروح', '34': 'شمال سيناء', '35': 'جنوب سيناء', '88': 'مواليد خارج الجمهورية',
};

/** أرقام عربي/فارسي → إنجليزي */
export const toLatinDigits = s => String(s || '')
  .replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x0660))
  .replace(/[۰-۹]/g, d => String(d.charCodeAt(0) - 0x06F0));

/**
 * الرقم القومي المصري (14 رقم): القرن (2 = 1900، 3 = 2000) + تاريخ الميلاد YYMMDD + كود المحافظة + مسلسل
 * (الخانة 13: فردي = ذكر، زوجي = أنثى) + رقم تحقق. بنتأكد من الشكل والتاريخ والمحافظة بس —
 * رقم التحقق طريقته مش منشورة رسمياً فمش بنحكم بيه.
 * @returns {{ valid: boolean, reason?: string, birth_date?: string, governorate?: string, gender?: 'male'|'female' }}
 */
export function nationalIdInfo(raw, today = new Date().toISOString().slice(0, 10)) {
  const id = toLatinDigits(raw).replace(/\D/g, '');
  if (id.length !== 14) return { valid: false, reason: 'الرقم القومي لازم يكون 14 رقم' };
  const century = { 2: 1900, 3: 2000 }[id[0]];
  if (!century) return { valid: false, reason: 'أول رقم في الرقم القومي لازم يكون 2 أو 3' };
  const y = century + Number(id.slice(1, 3)), m = Number(id.slice(3, 5)), d = Number(id.slice(5, 7));
  const dt = new Date(Date.UTC(y, m - 1, d));
  const iso = `${y}-${id.slice(3, 5)}-${id.slice(5, 7)}`;
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d || iso > today) {
    return { valid: false, reason: 'تاريخ الميلاد اللي جوه الرقم القومي مش مظبوط' };
  }
  const governorate = GOVERNORATES[id.slice(7, 9)];
  if (!governorate) return { valid: false, reason: 'كود المحافظة في الرقم القومي مش معروف' };
  return { valid: true, id, birth_date: iso, governorate, gender: Number(id[12]) % 2 ? 'male' : 'female' };
}

const NOISE = /جمهورية|مصر العربية|بطاقة|تحقيق الشخصية|الشخصية|وزارة|الداخلية|الأحوال المدنية/;
const ARABIC_LINE = /^[\u0600-\u06FF\s.\-ـ،]+$/;
const clean = s => s.replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '').replace(/[|_=~`'"“”«»<>]/g, ' ').replace(/\s+/g, ' ').trim();

/**
 * من نص الوش الأمامي للبطاقة: الاسم (أول سطرين عربي)، والعنوان (السطرين اللي بعدهم)، والرقم القومي.
 * أي حاجة مش متأكدين منها بترجع فاضية — والمحامي بيراجع قبل الحفظ.
 */
export function parseIdText(text, today) {
  const lines = String(text || '').split(/\r?\n/).map(clean).filter(Boolean);
  let nid = null, info = null, idLine = lines.length;
  lines.forEach((l, i) => {
    if (info) return;
    const digits = toLatinDigits(l).replace(/[\s\-]/g, '');
    for (const m of digits.matchAll(/\d{14}/g)) {
      const r = nationalIdInfo(m[0], today);
      if (r.valid) { nid = m[0]; info = r; idLine = i; break; }
      if (!nid) { nid = m[0]; idLine = i; }
    }
  });
  const body = lines.slice(0, idLine).filter(l => !NOISE.test(l) && /[\u0621-\u064A]/.test(l) && toLatinDigits(l).replace(/\D/g, '').length < 10);
  // الاسم: أول سطرين عربي بس (من غير أرقام). العنوان: اللي بعدهم لحد سطر الرقم القومي (ممكن فيه أرقام)
  const nameLines = [];
  let k = 0;
  for (; k < body.length && nameLines.length < 2; k++) {
    if (ARABIC_LINE.test(body[k]) && body[k].replace(/\s/g, '').length >= 2) nameLines.push(body[k]); else break;
  }
  const name = nameLines.join(' ').trim();
  const address = body.slice(k, k + 3).join('، ').trim();
  return {
    name: name.split(' ').length >= 2 ? name : '',
    address,
    national_id: nid || '',
    id_info: info || (nid ? nationalIdInfo(nid, today) : null),
  };
}

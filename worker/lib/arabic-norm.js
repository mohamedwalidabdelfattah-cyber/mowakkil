// worker/lib/arabic-norm.js
// توحيد الكتابة العربية للبحث بالكلمات (أرشيف النقض — FTS5).
// ⚠️ لازم تفضل مطابقة لـ laws-inbox/naqd/tools/arcnorm.py اللي اتبنى بيها الفهرس.
const DIAC = /[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g;
const PREFIX = /^(?:وال|بال|كال|فال|لل|ال)(?=\S{3,})/;
const MAP = { 'أ': 'ا', 'إ': 'ا', 'آ': 'ا', 'ٱ': 'ا', 'ى': 'ي', 'ة': 'ه', 'ؤ': 'و', 'ئ': 'ي' };

export function normArabic(s) {
  return String(s || '')
    .replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d))
    .replace(DIAC, '')
    .replace(/[أإآٱىةؤئ]/g, c => MAP[c])
    .replace(/[^\u0621-\u064A0-9]+/g, ' ')
    .split(' ').filter(Boolean)
    .map(w => w.replace(PREFIX, ''))
    .join(' ');
}

// كلمات ربط ملهاش لازمة في البحث (بعد التوحيد)
const STOP = new Set(['في', 'فى', 'من', 'علي', 'الي', 'عن', 'او', 'و', 'ان', 'انه', 'ما', 'لا', 'مع', 'هل', 'هو', 'هي',
  'ذلك', 'هذا', 'هذه', 'التي', 'الذي', 'كان', 'قد', 'به', 'بها', 'له', 'لها', 'حكم', 'نقض', 'مبدا', 'محكمه']);

// جملة MATCH آمنة: كل كلمة بين علامتين تنصيص (مفيش أوامر FTS من المستخدم)، والكلمات الطويلة بتطابق بالبداية
export function ftsQuery(q, { any = false } = {}) {
  const terms = [...new Set(normArabic(q).split(' ').filter(t => t && !STOP.has(t)))].slice(0, 8);
  if (!terms.length) return '';
  return terms.map(t => (t.length >= 4 && !/^\d+$/.test(t) ? `"${t}"*` : `"${t}"`)).join(any ? ' OR ' : ' ');
}

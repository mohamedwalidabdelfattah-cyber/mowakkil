// web/js/doc-templates-basis.js
// السند القانوني للصيغ: [مفتاح القانون، رقم المادة].
// رقم المادة لازم يكون موجود في المكتبة القانونية بتاعة البرنامج ومضمونه مطابق للصيغة.
// ده بيتراجع آلياً قبل كل نشر: scripts/check-templates.mjs (بيقارن بملف laws-articles-v3.sql).

export const LAW_NAMES = {
  civil:     { short: 'مدني',      name: 'القانون المدني',            match: ['القانون المدني'] },
  proc:      { short: 'مرافعات',   name: 'قانون المرافعات',           match: ['المرافعات'] },
  evidence:  { short: 'إثبات',     name: 'قانون الإثبات',             match: ['الإثبات', 'الاثبات'] },
  commerce:  { short: 'تجارة',     name: 'قانون التجارة',             match: ['قانون التجارة'] },
  penal:     { short: 'عقوبات',    name: 'قانون العقوبات',            match: ['قانون العقوبات'] },
  council:   { short: 'مجلس الدولة', name: 'قانون مجلس الدولة',       match: ['مجلس الدولة'] },
};

// مواد نصها في المكتبة مش متأكدين إنه آخر تعديل (مراجعة 23 ديسمبر 2026 — docs/ARTICLES-VERIFICATION-2026-12-23.md)
export const BASIS_NOTES = {
  'proc|248': 'غير مؤكد: نص م 248 مرافعات في المكتبة ناقصه فقرة نصاب الطعن بالنقض (اتضافت بالقانون 76 لسنة 2007 واتعدّل المبلغ بالقانون 157 لسنة 2024 اللي اتعمل بيه من أول أكتوبر 2024) — راجع النص الرسمي والنصاب قبل رفع الطعن.',
};
export const basisNote = (law, art) => BASIS_NOTES[`${law}|${art}`] || null;

export const basisLabel = (law, art) => `م ${art} ${LAW_NAMES[law]?.short || law}`;

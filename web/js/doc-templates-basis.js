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

export const basisLabel = (law, art) => `م ${art} ${LAW_NAMES[law]?.short || law}`;

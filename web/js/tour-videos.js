// web/js/tour-videos.js
// لينكات فيديوهات الشرح على يوتيوب لكل صفحة (لينك كامل أو الـ ID بس).
// صفحة من غير لينك → بياخد فيديو الصفحة الأم (cases-open ← cases)، ولو مفيش → لينك القناة في قايمة «شرح».
// قناة مُوكِّل — بتظهر في قايمة «شرح» لما الصفحة مالهاش فيديو خاص بيها
export const CHANNEL = 'https://www.youtube.com/@mowakkil';

// الدفعة التالتة (ديسمبر 2026) اتسجلت تاني لكل الصفحات بالميزات الجديدة — videos/YOUTUBE.md.
// لحد ما الفيديوهات الجديدة تترفع، اللينكات القديمة فاضلة شغالة (بس ناقصها الميزات الجديدة).
export const VIDEOS = {
  cases: 'oMJiIV0PrX0',
  agenda: 'wNWxejNvo9o',
  clients: 'm_Wz9pmDz8w',
  fees: 'a7o0iZjGLFY',
  search: 'Jg9cvTpLxl0',
  settings: 'kZx_Jz3DM3I',
  dashboard: '',
  tasks: '',
  lawyers: '',
  money: '',
  'money-expenses': '',
  'money-income': '',
  'money-invoices': '',
  'money-profit': '',
  'accounting-journal': '',
  'accounting-accounts': '',
  'accounting-pl': '',
  'accounting-bs': '',
  reports: '',
  calc: '',
  team: '',
  subscription: '',
  account: '',
};

// videos/make-scripts.mjs
// بيطلّع videos/SCRIPTS.md: سيناريو كل فيديو (اللي بيحصل على الشاشة + التعليق الصوتي) من نص الجولات نفسها،
// عشان الفيديو والشرح جوه النظام يفضلوا متطابقين. شغّله بعد أي تعديل في tours*.js:
//   node videos/make-scripts.mjs

import fs from 'fs';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';

const here = path.dirname(fileURLToPath(import.meta.url));
const { TOURS } = await import(pathToFileURL(path.join(here, '../web/js/tours.js')).href);

const ORDER = ['dashboard', 'cases', 'clients', 'agenda', 'fees', 'tasks', 'lawyers', 'search', 'money', 'money-expenses',
  'money-income', 'money-invoices', 'money-profit', 'accounting-journal', 'accounting-accounts', 'accounting-pl',
  'accounting-bs', 'reports', 'calc', 'team', 'settings', 'subscription', 'account'];

const plain = h => String(h || '').replace(/<br\s*\/?>/g, ' ').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
// وقت كل خطوة زي وضع autoplay في tour.js تقريباً
const secs = s => {
  const words = `${s.title || ''} ${plain(s.body)}`.split(/\s+/).length;
  return Math.round((s.hold ?? Math.max(3200, words * 330)) / 1000 + (s.el ? 1.5 : 0.5));
};
const action = s => {
  const bits = [];
  if (!s.el) bits.push('كارت في نص الشاشة');
  else bits.push('نور وسهم على العنصر');
  if (s.type != null && s.type !== '') bits.push(`المؤشر بيكتب «${typeof s.type === 'function' ? 'تاريخ تجريبي' : s.type}»`);
  else if (s.type === '') bits.push('المؤشر بيختار من القايمة');
  if (s.click) bits.push('دوسة تفتح اللي بعده');
  if (s.before) bits.push('بيفتح التاب/الوضع الأول');
  if (s.optional) bits.push('(لو موجود)');
  return bits.join('، ');
};

let md = `# سيناريوهات فيديوهات شرح مُوكِّل

> الملف ده متولّد من \`web/js/tours*.js\` بالأمر \`node videos/make-scripts.mjs\` — متعدّلوش بإيدك.
> الفيديو بيتسجل أوتوماتيك بـ \`node videos/record-tour.mjs\` (التعليمات في أول السكربت): كارت عنوان (3 ثواني) ← الجولة ← كارت ختام (4.5 ثانية).
> **التعليق الصوتي** = نص كل خطوة بالمصري. لو هتسجّل صوت: اقرا كل سطر وانت شايف الخطوة بتاعته على الشاشة، والمدة جنبه تقريبية.
> الفيديوهات بتتسجل من غير صوت؛ ممكن تضيف التعليق على يوتيوب (Studio ← المحرر ← صوت) أو في أي برنامج مونتاج.

`;
let n = 0;
for (const view of ORDER) {
  const t = TOURS[view];
  if (!t) continue;
  n++;
  const total = t.steps.reduce((a, s) => a + secs(s), 0) + 8;
  md += `---\n\n## ${n}) ${t.title} — \`${view}.webm\` (حوالي ${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')} دقيقة)\n\n`;
  md += `**كارت البداية:** مُوكِّل — نظام إدارة مكاتب المحاماة / ${t.title}\n\n`;
  md += `| # | على الشاشة | التعليق الصوتي | ثواني |\n|---|---|---|---|\n`;
  t.steps.forEach((s, i) => {
    md += `| ${i + 1} | **${plain(s.title)}** — ${action(s)} | ${plain(s.body).replace(/\|/g, '/')} | ${secs(s)} |\n`;
  });
  md += `\n**كارت الختام:** جرّب مُوكِّل مجاناً 15 يوم — الشرح ده موجود جوه النظام في كل صفحة: زرار ▶ شرح.\n\n`;
}
fs.writeFileSync(path.join(here, 'SCRIPTS.md'), md);
console.log('SCRIPTS.md:', n, 'فيديو');

// scripts/build-admin.mjs
// بيجمّع لوحة الإدارة في dist/admin: ملفات admin/ + الملفات المشتركة من تطبيق المكاتب (الخطوط والستايل وأدوات التليفون والتصدير).
// تطبيق المكاتب (web/) مابقاش فيه أي كود للوحة الإدارة.
//   node scripts/build-admin.mjs   ← بعدها: npm run deploy:admin
import fs from 'node:fs';
import path from 'node:path';

const OUT = 'dist/admin';
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
const copy = (src, dst) => { fs.mkdirSync(path.dirname(dst), { recursive: true }); fs.cpSync(src, dst, { recursive: true }); };

copy('admin', OUT);
for (const f of ['fonts.css', 'design-system.css', 'styles.css', 'styles.clean.css', 'theme.css', 'tour.css']) copy(`web/assets/${f}`, `${OUT}/assets/${f}`);
copy('web/assets/fonts', `${OUT}/assets/fonts`);
copy('web/assets/logos', `${OUT}/assets/logos`);
for (const f of ['phone.js', 'country.js', 'exporter.js', 'tour.js']) copy(`web/js/${f}`, `${OUT}/js/${f}`);

const n = (d) => fs.readdirSync(d, { recursive: true }).length;
console.log(`✓ dist/admin جاهز (${n(OUT)} ملف)`);

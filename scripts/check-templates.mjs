// scripts/check-templates.mjs
// فحص مكتبة الصيغ قبل النشر:  node scripts/check-templates.mjs
//  1) كل id فريد، وكل صيغة ليها قسم موجود وعنوان ووصف ونص.
//  2) كل {{خانة}} في النص ليها تعريف في fields، ومفيش خانة متعرفة ومش مستخدمة.
//  3) كل سند [قانون، مادة] موجود فعلاً في ملف المواد laws-articles-v3.sql (من غير ما حد يخترع رقم مادة).
//     وبيطبع أول سطر من نص كل مادة عشان المراجع البشري يتأكد إن المضمون مطابق.
//     القوانين اللي مش في الملف ده (أحوال شخصية، عمل 14/2025، إجراءات جنائية، مستهلك…) بتتراجع على
//     لقطة من المكتبة الحية: scripts/basis-live-snapshot.json — والمادة لازم تكون مش ملغاة.
import fs from 'node:fs';
import { CATEGORIES_EG, TEMPLATES_EG } from '../web/js/doc-templates-eg.js';
import { CATEGORIES_EG_MORE, TEMPLATES_EG_MORE } from '../web/js/doc-templates-eg-more.js';
import { LAW_NAMES } from '../web/js/doc-templates-basis.js';

const cats = new Set([...CATEGORIES_EG, ...CATEGORIES_EG_MORE].map(c => c.id));
const all = [...TEMPLATES_EG, ...TEMPLATES_EG_MORE];
const errors = [];
const ids = new Set();

for (const t of all) {
  const where = t.id || t.title;
  if (!t.id || ids.has(t.id)) errors.push(`${where}: id مكرر أو ناقص`);
  ids.add(t.id);
  if (!cats.has(t.cat)) errors.push(`${where}: القسم «${t.cat}» مش موجود`);
  if (!t.title || !t.desc || !t.body) errors.push(`${where}: ناقص عنوان/وصف/نص`);
  const keys = new Set((t.fields || []).map(f => f.k));
  if (keys.size !== (t.fields || []).length) errors.push(`${where}: خانة متكررة في fields`);
  const used = new Set([...t.body.matchAll(/\{\{(\w+)\}\}/g)].map(m => m[1]));
  for (const k of used) if (!keys.has(k)) errors.push(`${where}: {{${k}}} مستخدمة ومش متعرفة`);
  for (const k of keys) if (!used.has(k)) errors.push(`${where}: الخانة «${k}» متعرفة ومش مستخدمة في النص`);
  if (/\$\{|undefined|\[object/.test(t.body)) errors.push(`${where}: نص فيه بقايا كود`);
  for (const b of t.basis || []) {
    if (!Array.isArray(b) || b.length !== 2 || !LAW_NAMES[b[0]] || !Number.isInteger(b[1])) errors.push(`${where}: سند غلط ${JSON.stringify(b)}`);
  }
}

// --- المواد من ملف المكتبة
const SQL = new URL('../laws-articles-v3.sql', import.meta.url);
const sql = fs.existsSync(SQL) ? fs.readFileSync(SQL, 'utf8') : '';
const LAW_IN_SQL = { civil: 'القانون المدني', proc: 'قانون المرافعات', evidence: 'قانون الإثبات', commerce: 'قانون التجارة',
  penal: 'قانون العقوبات المصري', council: 'قانون مجلس الدولة' };
const db = new Map();
if (sql) {
  const rx = /VALUES \('((?:[^']|'')*)', '((?:[^']|'')*)', '((?:[^']|'')*)'/g;
  let m;
  while ((m = rx.exec(sql))) {
    const n = m[2].replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/\D/g, '');
    const key = `${m[1]}|${n}`;
    if (!db.has(key)) db.set(key, m[3].replace(/''/g, "'").replace(/^[-\s]+/, '').replace(/\s+/g, ' ').slice(0, 90));
  }
}
// --- لقطة المكتبة الحية
const SNAP = new URL('./basis-live-snapshot.json', import.meta.url);
const snap = fs.existsSync(SNAP) ? JSON.parse(fs.readFileSync(SNAP, 'utf8')).laws : {};
const fromSnap = (law, art) => {
  const a = snap[law]?.articles?.[art];
  if (!a) return null;
  return a.status === 'repealed' || a.status === 'unofficial' ? { bad: a.status } : { txt: a.text };
};

const cited = new Map();
for (const t of all) for (const [law, art] of t.basis || []) {
  const k = `${law}|${art}`;
  if (!cited.has(k)) cited.set(k, []);
  cited.get(k).push(t.id);
}
const report = [];
for (const [k, users] of [...cited].sort()) {
  const [law, art] = k.split('|');
  let txt = LAW_IN_SQL[law] ? db.get(`${LAW_IN_SQL[law]}|${art}`) : null;
  let src = '';
  if (!txt) {
    const s2 = fromSnap(law, art);
    if (s2?.bad) { errors.push(`السند م ${art} ${LAW_NAMES[law]?.short}: المادة حالتها «${s2.bad}» في المكتبة (${users.join('، ')})`); continue; }
    txt = s2?.txt; src = ' [لقطة حية]';
  }
  if (!sql && !txt) continue;
  if (!txt) errors.push(`السند م ${art} ${LAW_NAMES[law]?.short}: مش موجود في المكتبة (${users.join('، ')})`);
  else report.push(`م ${art} ${LAW_NAMES[law].short}${src}: ${txt}…  ← ${users.length} صيغة`);
}

const byCat = {};
for (const t of all) byCat[t.cat] = (byCat[t.cat] || 0) + 1;
console.log(`الصيغ: ${all.length} — ${Object.entries(byCat).map(([c, n]) => `${c} ${n}`).join('، ')}`);
console.log(`مواد مستشهد بيها: ${cited.size}${sql ? '' : ' (⚠️ ملف المواد مش موجود، مااتراجعتش)'}`);
if (process.argv.includes('--articles')) console.log(report.join('\n'));
if (errors.length) { console.error(`\n❌ ${errors.length} مشكلة:\n` + errors.join('\n')); process.exit(1); }
console.log('✅ كله سليم');

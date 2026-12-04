// scripts/verify-playbooks.mjs
// بيتأكد إن كل مادة أساسية (core) في المهارات التفصيلية موجودة في قاعدة القوانين (D1 الحقيقية)
// وإن نصها فيه الكلمة المتوقعة (expect) — عشان ميتحطش رقم مادة غلط في المهارات.
//   node scripts/verify-playbooks.mjs
import { execSync } from 'node:child_process';
import { PLAYBOOKS, LAWS } from '../worker/services/legal-playbooks.js';
import { normalizeAr } from '../worker/lib/citations.js';

const refs = [];
const seen = new Set();
for (const pb of PLAYBOOKS) for (const r of pb.core || []) {
  const k = `${r.law}:${r.n}`;
  if (!seen.has(k)) { seen.add(k); refs.push({ ...r, pb: pb.id }); }
}
// استعلام قصير (سطر الأوامر في ويندوز له حد للطول) والفلترة الدقيقة هنا
const lawsIn = [...new Set(refs.map(r => `'${LAWS[r.law].db}'`))].join(',');
const numsIn = [...new Set(refs.map(r => `'المادة ${r.n}'`))].join(',');
const sql = `SELECT law_name, article_number, article_text FROM law_articles WHERE country='EG' AND COALESCE(status,'active')!='repealed' AND law_name IN (${lawsIn}) AND article_number IN (${numsIn})`;
const out = execSync(`npx wrangler d1 execute mowakkil-db-v2 --remote --json --command "${sql}"`,
  { encoding: 'utf8', maxBuffer: 50 * 1024 * 1024, stdio: ['ignore', 'pipe', 'inherit'] });
const rows = JSON.parse(out.slice(out.indexOf('[')))[0].results;

let bad = 0;
for (const r of refs) {
  const texts = rows.filter(x => x.law_name === LAWS[r.law].db && x.article_number === `المادة ${r.n}`)
    .map(x => normalizeAr(x.article_text));
  const ok = texts.some(t => t.includes(normalizeAr(r.expect)));
  if (!ok) bad++;
  console.log(`${ok ? '✓' : '✗'} ${r.pb.padEnd(20)} ${LAWS[r.law].db} م${r.n} ← "${r.expect}"${texts.length ? '' : ' (مش موجودة)'}`);
}
console.log(`\n${refs.length - bad}/${refs.length} مادة متطابقة`);
process.exit(bad ? 1 : 0);

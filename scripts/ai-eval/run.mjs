// scripts/ai-eval/run.mjs — اختبار جودة الذكاء الاصطناعي قبل/بعد على قضايا الاختبار
// التشغيل: wrangler dev --remote --port 8788 --var AI_EVAL_KEY:<key>  ثم:
//   node scripts/ai-eval/run.mjs <key> [--full] [--old] [--only=اسم] [--out=ملف.json]
import fs from 'node:fs';
import { CASES } from './cases.mjs';

const key = process.argv[2];
const full = process.argv.includes('--full');
const old = process.argv.includes('--old');
const only = (process.argv.find(a => a.startsWith('--only=')) || '').slice(7);
const outFile = (process.argv.find(a => a.startsWith('--out=')) || '').slice(6);
const base = process.env.EVAL_URL || 'http://localhost:8788';

const results = [];
for (const c of CASES.filter(c => !only || only.split(',').some(o => c.name.includes(o)))) {
  const r = await fetch(`${base}/api/dev/ai-eval`, {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-eval-key': key },
    body: JSON.stringify({ ...c, full, old }),
  });
  const j = await r.json();
  results.push(j);
  const okSkill = j.after?.ids?.[0] === c.expect;
  console.log(`\n■ ${c.name}  [المهارة: ${j.after?.ids?.join('+') || '—'} ${okSkill ? '✓' : '✗'} · ${j.after?.detection}]`);
  console.log(`  قبل: ${(j.before?.articles || []).slice(0, 6).join(' | ') || '—'}`);
  console.log(`  بعد: ${(j.after?.articles || []).slice(0, 8).join(' | ') || '—'}`);
  if (full) {
    if (old) console.log(`  رد قبل: ${j.before?.error || ''} خروج عن الموضوع: ${JSON.stringify(j.before?.off_topic)} · ${j.before?.provider || ''}`);
    console.log(`  رد بعد: ${j.after?.error || ''} خروج عن الموضوع: ${JSON.stringify(j.after?.off_topic)} · إعادة: ${JSON.stringify(j.after?.retried)} · ${j.after?.provider || ''} · ${j.ms}ms`);
    console.log(`  التكييف: ${String(j.after?.result?.classification || '').slice(0, 220)}`);
  }
}
if (outFile) fs.writeFileSync(outFile, JSON.stringify(results, null, 2));

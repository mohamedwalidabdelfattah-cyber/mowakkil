// scripts/ai-eval/extract-test.mjs — اختبار قراءة الملفات (PDF ممسوح، صور موبايل) زي /api/analyze/extract
// التشغيل: wrangler dev --remote --port 8788 --var AI_EVAL_KEY:<key>  ثم:
//   node scripts/ai-eval/extract-test.mjs <key> <ملف1> [ملف2 ...] [--strict] [--expect=كلمة1,كلمة2] [--out=ملف.txt]
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const key = args[0];
const strict = args.includes('--strict');
const expect = ((args.find(a => a.startsWith('--expect=')) || '').slice(9)).split(',').filter(Boolean);
const outFile = (args.find(a => a.startsWith('--out=')) || '').slice(6);
const files = args.slice(1).filter(a => !a.startsWith('--'));
const base = process.env.EVAL_URL || 'http://localhost:8788';

const r = await fetch(`${base}/api/dev/ai-eval`, {
  method: 'POST', headers: { 'content-type': 'application/json', 'x-eval-key': key },
  body: JSON.stringify({ mode: 'extract', strict, files: files.map(f => ({ name: path.basename(f), data: fs.readFileSync(f).toString('base64') })) }),
});
const j = await r.json();
const norm = s => String(s || '').replace(/[ًٌٍَُِّْ]/g, '').replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/[إأآ]/g, 'ا');
const text = norm(j.text);
console.log(`${strict ? '[سري] ' : ''}${j.ms}ms · ${(j.text || '').length} حرف · ${JSON.stringify(j.files || j)}`);
if (expect.length) {
  const miss = expect.filter(w => !text.includes(norm(w)));
  console.log(miss.length ? `✗ ناقص: ${miss.join(' | ')}` : `✓ كل الكلمات المتوقعة موجودة (${expect.length})`);
}
if (outFile) fs.writeFileSync(outFile, j.text || '');

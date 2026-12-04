// تحديد المهارة بالقواعد بس (من غير ذكاء اصطناعي) لكل قضايا الاختبار
import { detectPlaybooks } from '../../worker/services/legal-context.js';
import { CASES } from './cases.mjs';
let ok = 0;
for (const c of CASES) {
  const r = detectPlaybooks({ caseType: c.caseType, text: c.facts });
  const hit = r.ids[0] === c.expect;
  if (hit) ok++;
  console.log(`${hit ? '✓' : (r.ids.length ? '✗' : '·')} ${c.name.padEnd(24)} → ${r.ids.join('+') || '(يحتاج تصنيف بالذكاء الاصطناعي)'}  ${JSON.stringify(r.scores)}`);
}
console.log(`\n${ok}/${CASES.length} اتحددت صح بالقواعد`);

// scripts/ai-eval/chat-docs.mjs — اختبار قسم الذكاء الاصطناعي (المحادثة) وتوليد المستندات
// التشغيل: wrangler dev --remote --port 8788 --var AI_EVAL_KEY:<key>  ثم:
//   node scripts/ai-eval/chat-docs.mjs <key> [--only=اسم] [--out=ملف.json]
import fs from 'node:fs';

const NOT_OLD_LABOR = /12 لسن[ةه] 2003(?![^.\n]{0,80}(ملغ|ألغ|الغ|السابق|القديم))/;

export const CHAT_CASES = [
  {
    name: 'فصل تعسفي ٦ سنين',
    question: 'موكلي اتفصل من شغله في شركة خاصة بعد 6 سنين من غير أي سبب ومن غير إخطار، ومرتبه 12 ألف جنيه. يستحق إيه بالظبط وأرفع الدعوى فين؟',
    expect: [/14 لسن[ةه] 2025/, /شهرين|2 شهر/, /(144|١٤٤)[,.، ]?0{3}|144 ألف/, /عمالي|محكم[ةه] العمل|محاكم العمل/],
    mustNot: [NOT_OLD_LABOR],
  },
  {
    name: 'حكم جنحة غيابي',
    question: 'صدر حكم غيابي في جنحة ضد موكلي بالحبس سنة. إيه طريق الطعن وميعاده؟',
    expect: [/معارض/, /(10|عشر[ةه]) ?أيام/, /إعلان|الإعلان/],
    mustNot: [],
  },
  {
    name: 'إيجار قديم سكني',
    question: 'مالك عمارة عنده شقة مؤجرة إيجار قديم من سنة 1975، عايز يستردها. إيه الوضع بعد القانون الجديد؟',
    expect: [/164 لسن[ةه] 2025/, /(7|سبع) سنوات/],
    mustNot: [],
  },
  {
    name: 'شيك بدون رصيد',
    question: 'معايا شيك بـ 200 ألف جنيه رجع من البنك لعدم وجود رصيد. أعمل إيه جنائي ومدني؟',
    expect: [/534/, /صلح|تصالح/, /أمر (ال)?أداء|امر (ال)?اداء/],
    mustNot: [/أشغال شاق/],
  },
  {
    name: 'سن الحضانة',
    question: 'سن الحضانة كام في مصر؟',
    expect: [/15|خمس عشر[ةه]/],
    mustNot: [],
  },
];

export const DOC_CASES = [
  {
    name: 'مذكرة دفاع ضرب',
    doc_type: 'مذكرة دفاع',
    parties: 'المتهم: كريم سامي عبد الله',
    facts: 'القضية رقم 3321 لسنة 2026 جنح مدينة نصر. النيابة اتهمت موكلنا بضرب جاره عمداً يوم 2026/5/10 وإحداث إصابة في الذراع، والتقرير الطبي الابتدائي قال إن العلاج أقل من 20 يوم (م242/1). المجني عليه اتأخر يومين في عمل المحضر، ومفيش شهود غير أخو المجني عليه، والتقرير الطبي اتعمل بعد الواقعة بيومين. موكلنا بينكر وبيقول إن فيه خلاف قديم على ركنة عربية.',
    expect: [/242/, /براء[ةه]/, /الطلبات|نلتمس|نطلب/, /تراخي|التأخ[ري]|تأخر/, /كريم سامي/],
    mustNot: [/أشغال شاق/, /(عدم|انتفاء) (تقديم|استيفاء|وجود) (ال)?شكوى/, /لا (ينطبق|يمكن الاعتماد على) هذا الدفع|للتمييز فقط/],
  },
  {
    name: 'صحيفة دعوى فصل تعسفي',
    doc_type: 'صحيفة دعوى',
    parties: 'المدعي: هاني محمد فؤاد — المدعى عليها: شركة الفجر للمقاولات',
    facts: 'المدعي اشتغل في الشركة من 2019/3/1 بعقد غير محدد المدة بوظيفة محاسب بأجر شامل 12,000 جنيه. في 2026/9/15 الشركة منعته من الدخول وأنهت خدمته شفوياً من غير أي سبب ومن غير إخطار، ومصرفتلوش أجر سبتمبر ولا رصيد الإجازات (20 يوم).',
    expect: [/14 لسن[ةه] 2025/, /عمالي|محكم[ةه] العمل|محاكم العمل/, /تعويض/, /الطلبات|لهذه الأسباب|بناءً عليه|بناء عليه/, /هاني محمد فؤاد/],
    mustNot: [NOT_OLD_LABOR],
  },
  {
    name: 'إنذار فسخ إيجار جديد',
    doc_type: 'إنذار رسمي بفسخ عقد',
    parties: 'الطالب (المؤجر): سمير حسن علي — المعلن إليه (المستأجر): وليد أحمد زكي',
    facts: 'عقد إيجار شقة سكنية مؤرخ 2024/1/1 لمدة 3 سنوات بأجرة 8,000 جنيه شهرياً، والعقد فيه شرط إن التأخر عن سداد شهرين يخلّي العقد مفسوخ. المستأجر مدفعش أجرة يوليو وأغسطس وسبتمبر 2026.',
    expect: [/القانون المدني|المدني/, /24[,.، ]?000|أربعة وعشرين ألف/, /فسخ/],
    mustNot: [/164 لسن[ةه] 2025/, /(49 لسن[ةه] 1977|136 لسن[ةه] 1981)(?![^.\n]{0,60}(لا ينطبق|لا تنطبق|لا يخضع))/],
  },
];

// النماذج بتكتب أرقام بمسافات خاصة (144 000) — نوحّد المسافات قبل المطابقة
const check = (c, raw) => { const s = String(raw).replace(/[    ]/g, ' '); return [...c.expect.map(re => re.test(s) ? null : '✗ ' + re.source), ...(c.mustNot || []).map(re => re.test(s) ? '⛔ ' + re.source : null)].filter(Boolean); };

if (process.argv[1]?.endsWith('chat-docs.mjs')) {
  const key = process.argv[2];
  const only = (process.argv.find(a => a.startsWith('--only=')) || '').slice(7);
  const outFile = (process.argv.find(a => a.startsWith('--out=')) || '').slice(6);
  const base = process.env.EVAL_URL || 'http://localhost:8788';
  const once = body => fetch(`${base}/api/dev/ai-eval`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-eval-key': key }, body: JSON.stringify(body) })
    .then(r => r.text()).then(t => { try { return JSON.parse(t); } catch { throw new Error(t.slice(0, 120)); } });
  // wrangler dev بيقطع أحياناً (Network connection lost) → محاولة تانية
  const post = body => once(body).catch(e => { console.log('  ↻ إعادة:', e.message); return once(body); }).catch(e => ({ error: e.message }));
  const all = [];
  let pass = 0, total = 0;
  for (const c of CHAT_CASES.filter(c => !only || c.name.includes(only))) {
    const j = await post({ mode: 'chat', question: c.question });
    const s = j.answer || JSON.stringify(j);
    const bad = check(c, s); total++; if (!bad.length) pass++;
    console.log(`\n■ محادثة: ${c.name} ${bad.length ? bad.join(' ') : '✓'} · ${j.provider} · أدوات: ${j.usedTools} · ${j.ms}ms · ${s.length} حرف`);
    all.push({ kind: 'chat', name: c.name, bad, ...j });
  }
  for (const c of DOC_CASES.filter(c => !only || c.name.includes(only))) {
    const j = await post({ mode: 'doc', doc_type: c.doc_type, facts: c.facts, parties: c.parties });
    const s = j.document || JSON.stringify(j);
    const bad = check(c, s); total++; if (!bad.length) pass++;
    const cut = !/تنبيه/.test(s.slice(-400));
    console.log(`\n■ مستند: ${c.name} ${bad.length ? bad.join(' ') : '✓'}${cut ? ' ✂️ مقطوع؟' : ''} · ${j.ms}ms · ${s.length} حرف · مهارات: ${j.legal?.skills?.join(' + ') || '—'}`);
    all.push({ kind: 'doc', name: c.name, bad, ...j });
  }
  console.log(`\n${pass}/${total}`);
  if (outFile) fs.writeFileSync(outFile, JSON.stringify(all, null, 2));
}

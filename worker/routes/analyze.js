// worker/routes/analyze.js
import { ok, fail, cors } from '../lib/response.js';
import { requireFeature } from '../middleware/feature-gate.js';
import { extractJson } from '../lib/json-extract.js';
import { chatCompletion } from '../services/llm.js';
import { getSkill, formatSkill, GENERAL_METHOD } from '../services/legal-skills.js';
import { buildLegalContext, STRICT_RULES, findOffTopic, offTopicFeedback, contextMeta, naqdBrief } from '../services/legal-context.js';
import { getCaseDocumentsText } from '../services/doc-text.js';
import { readFileText, geminiOcr, ocrAvailable, MAX_OCR_FILE_BYTES } from '../services/ocr.js';
import { toInt } from '../lib/validation.js';
import { canAccessCase } from '../lib/permissions.js';
import { requireClientDataAi, routeFor } from '../lib/ai-privacy.js';
import { createMasker } from '../lib/redact.js';
import { verifyResult } from '../lib/citations.js';
import { officeCountry, localizeLegalPrompt } from '../lib/country.js';
import { aiUserError } from '../lib/ai-errors.js';

export const routes = [
  { method: 'POST', path: '/api/analyze/contract', handler: analyzeContract },
  { method: 'POST', path: '/api/analyze/case', handler: analyzeCase },
  { method: 'POST', path: '/api/analyze/document', handler: analyzeDocument },
  { method: 'POST', path: '/api/analyze/judgment', handler: analyzeJudgment },
  { method: 'POST', path: '/api/analyze/compare', handler: analyzeCompare },
  // قراءة ملفات (PDF ممسوح، صور موبايل، Word) على السيرفر بأقوى قراءة متاحة
  { method: 'POST', path: '/api/analyze/extract', handler: extractFiles },
  { method: 'GET',  path: '/api/analyze/history', handler: getHistory },
  { method: 'GET',  path: /^\/api\/analyze\/history\/(\d+)$/, handler: getHistoryItem },
  // ✅ تحليل قضية محفوظة بالذكاء الاصطناعي (مع المهارات القانونية + المواد من الداتابيز)
  { method: 'POST', path: /^\/api\/cases\/(\d+)\/analyze$/,  handler: analyzeSavedCase },
  { method: 'GET',  path: /^\/api\/cases\/(\d+)\/analyses$/, handler: listCaseAnalyses },
];

export async function runJsonPrompt(env, system, prompt, maxTokens = 3000, { route = 'any', masker = null } = {}) {
  const { message, provider } = await chatCompletion(env, {
    route,
    masker,
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: prompt },
    ],
    maxTokens,
    temperature: 0.2,
    timeoutMs: 60000,
  });
  const raw = message.content || '';
  let result;
  try {
    result = extractJson(raw);
  } catch (e) {
    console.warn('JSON extract failed:', e.message);
    result = { summary: raw.slice(0, 1500), _raw: true };
  }
  return { result, provider };
}

async function saveAnalysis(env, { officeId, userId, type, title, input, result, fileName = null, caseId = null }) {
  const json = JSON.stringify(result);
  try {
    if (caseId) {
      const r = await env.DB.prepare(
        `INSERT INTO analyses (office_id, user_id, type, title, input_text, result_json, file_name, case_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      ).bind(officeId, userId, type, title, input, json, fileName, caseId).run();
      return r.meta.last_row_id;
    }
  } catch (e) {
    // عمود case_id لسه مش موجود (migration 024 ما اتطبقتش) — نحفظ من غيره
    console.warn('save with case_id failed, retrying without:', e.message);
  }
  try {
    const r = await env.DB.prepare(
      `INSERT INTO analyses (office_id, user_id, type, title, input_text, result_json, file_name)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).bind(officeId, userId, type, title, input, json, fileName || (caseId ? `case:${caseId}` : null)).run();
    return r.meta.last_row_id;
  } catch (e) {
    console.warn('Save failed:', e.message);
    return null;
  }
}

// ============================================================
// Prompts (تحليل استراتيجي)
// ============================================================

export const SYSTEM_PROMPT = `أنت مستشار قانوني مصري خبير، بتفكر زي محامٍ شاطر مش زي روبوت.
- بتحلل النصوص القانونية وتستنتج منها إجابات عملية.
- بتربط المواد القانونية ببعضها لو ده يخدم الإجابة.
- بتبين للمستخدم إيه اللي في صالحه وإيه اللي ضده.
- بترد بالعربية الفصحى الرسمية.
- لا تخترع مواد قانونية غير موجودة.
- ترجع JSON صالح فقط. لا تكتب أي كلام خارج JSON.

**ملاحظة مهمة:** ممكن النص اللي هيجيلك يكون فيه حروف عربية مقطعة أو معكوسة (بسبب استخراج PDF). حاول تفهم المعنى من السياق، ولو مش قادر تفهم، قول "النص غير مقروء" في الـ summary.

**قاعدة أساسية:** استخرج **كل التفاصيل المحددة** من النص (أسماء، تواريخ، مبالغ، شروط، بنود). متكتبش كلام عام زي "تواريخ مهمة" أو "مبالغ مالية" — اكتب التفاصيل الفعلية.`;

export const PROMPTS = {
  contract: `حلل العقد التالي تحليلاً قانونياً عميقاً.

**اقرأ النص بعناية واستخرج:**
1. **ملخص العقد:** نوع العقد، الأطراف (بأسمائهم)، الموضوع، المدة.
2. **المخاطر القانونية:** بنود فيها مخاطر + درجة الخطورة (high/medium/low) + شرح المخاطر.
3. **البنود اللي محتاجة تعديل:** البند + المشكلة + اقتراح بديل.
4. **التوصيات العملية:** خطوات محددة.
5. **التقييم العام:** من 10.

**قواعد:**
- اذكر أسماء الأطراف الحقيقية من النص.
- اذكر التواريخ والمبالغ الفعلية.
- كل خطر أو بند مجحف: اقتبس رقم البند أو جملته من العقد، واذكر القاعدة القانونية اللي بتحكمه (من المواد المرفقة أو المبدأ لو مش متأكد من الرقم).
- نبّه على البنود الباطلة بقوة القانون (زي الإعفاء من المسئولية عن الغش، أو شرط جزائي مبالغ فيه قابل للتخفيض، أو مخالفة قانون العمل/الإيجار الآمر).
- نبّه على اللي **ناقص** من العقد مش بس اللي مكتوب: (ميعاد التسليم، طريقة السداد، الإخطار، فض النزاع والمحكمة المختصة، الضمانات).
- لو النص مش مقروء، قول "النص غير مقروء" في summary.

أرجع JSON فقط:
{
  "summary": "نص - يشمل نوع العقد والأطراف",
  "risks": [{"risk": "نص", "clause": "رقم البند أو اقتباس منه", "explanation": "نص مع السند القانوني", "severity": "high|medium|low"}],
  "missing_clauses": ["بند ناقص ومحتاج يتضاف + ليه"],
  "unfair_terms": [{"clause": "نص", "issue": "نص", "suggestion": "نص"}],
  "recommendations": ["نص"],
  "overall_assessment": "نص",
  "obligations": [{"party": "الطرف الملتزم", "obligation": "الالتزام بالتحديد", "due": "موعده إن وجد"}],
  "key_dates": [{"date": "YYYY-MM-DD أو فاضي لو التاريخ مش محدد بيوم", "title": "عنوان قصير (مثلاً: آخر موعد لسداد القسط الثاني)", "detail": "التفاصيل والبند"}]
}
- key_dates: كل موعد يستاهل تذكير (سداد، تسليم، تجديد، إخطار قبل الانتهاء، انتهاء العقد). احسب التاريخ لو العقد بيحدده بمدة من تاريخ معروف.`,

  case: `حلل القضية التالية تحليلاً استراتيجياً.

**اقرأ النص بعناية واستخرج:**
1. **ملخص القضية:** الأطراف (بأسمائهم)، الموضوع، المطالب، المحكمة.
2. **نقاط القوة:** نقاط محددة مع شرح.
3. **نقاط الضعف:** نقاط محددة مع شرح.
4. **الدفوع المقترحة:** شكلية/موضوعية، مع الأساس القانوني (رقم المادة واسم القانون).
5. **المخاطر المحتملة.**
6. **التوصيات والخطوات الجاية.**
7. **تقييم فرص النجاح:** عالي/متوسط/منخفض.

**قواعد:**
- اذكر أسماء الأطراف الحقيقية.
- اذكر أرقام المواد القانونية الفعلية لو موجودة في النص.
- لو النص مش مقروء، قول "النص غير مقروء" في summary.

أرجع JSON فقط:
{
  "summary": "نص",
  "strengths": ["نص"],
  "weaknesses": ["نص"],
  "defenses": [{"type": "شكلي|موضوعي", "defense": "نص", "legal_basis": "نص"}],
  "risks": ["نص"],
  "recommendations": ["نص"],
  "success_probability": "عالي|متوسط|منخفض"
}`,

  document: `استخرج **كل التفاصيل المحددة** من المستند التالي.

**اقرأ النص بعناية واستخرج:**
1. **ملخص المستند:** نوع المستند، الموضوع، الأطراف.
2. **الأطراف:** أسماء كاملة + صفاتهم (موكل/خصم/شاهد).
3. **التواريخ:** كل تاريخ مع وصفه (تاريخ التوقيع، بداية العقد، نهاية العقد...).
4. **المبالغ:** كل مبلغ مع وصفه (إيجار شهري، تأمين، شرط جزائي...).
5. **الوقائع الأساسية:** كل واقعة محددة.
6. **المسائل القانونية:** كل مسألة مع شرح.
7. **المعلومات الناقصة:** إيه اللي مش واضح في النص.

**قواعد صارمة:**
- **ممنوع** تكتب كلام عام زي "تواريخ مهمة" أو "مبالغ مالية". اكتب **التفاصيل الفعلية**.
- مثال: بدل "مبالغ مالية" اكتب "إيجار شهري: 5000 جنيه، تأمين: 10000 جنيه".
- بدل "تواريخ مهمة" اكتب "تاريخ التوقيع: 2026/01/15، نهاية العقد: 2031/01/15".
- لو النص مش مقروء (حروف مقطعة)، قول "النص غير مقروء — يرجى لصق النص يدوياً" في summary.

أرجع JSON فقط:
{
  "summary": "نص",
  "parties": ["اسم - صفة"],
  "dates": ["تاريخ - وصف"],
  "amounts": ["مبلغ - وصف"],
  "key_facts": ["نص"],
  "legal_issues": ["نص"],
  "missing_info": ["نص"],
  "key_dates": [{"date": "YYYY-MM-DD أو فاضي", "title": "عنوان قصير", "detail": "التفاصيل"}]
}
- key_dates: المواعيد المستقبلية اللي تستاهل تذكير أو مهمة (جلسة، مهلة، سداد، انتهاء).`,

  judgment: `حلل الحكم القضائي التالي تحليلاً عملياً لمحامٍ يقرر هيعمل إيه بعده.

**استخرج:**
1. بيانات الحكم: المحكمة، رقم الدعوى، تاريخ الحكم، الأطراف.
2. المنطوق بدقة كما ورد.
3. الحكم لصالح مين.
4. طريق الطعن المناسب (استئناف / نقض / معارضة / اعتراض / التماس…) وميعاده بالأيام وبداية حسابه (من تاريخ صدور الحكم أو من تاريخ الإعلان) مع السند القانوني — وفقاً لقانون الدولة ونوع الدعوى.
   - خد نوع الطعن وميعاده من «المهارة القانونية» و«الوضع التشريعي الحالي» المرفقين أولاً (مثلاً: أحكام الجنايات أول درجة بقت بتتستأنف أمام محكمة الجنايات المستأنفة). لو الميعاد مش فيهم ومش متأكد منه اكتب "(يُراجع النص)" بدل ما تخمّن.
   - حدد هل الحكم حضوري أو غيابي أو حضوري اعتباري من واقع النص، لأن ده بيغيّر طريق الطعن وبداية الميعاد.
   - لو تاريخ الحكم موجود احسب آخر يوم للطعن وحطه في key_dates.
5. أسباب الطعن المحتملة (الخطأ في تطبيق القانون، القصور في التسبيب، الفساد في الاستدلال، الإخلال بحق الدفاع، مخالفة الثابت بالأوراق…) مع شرح كل سبب من واقع الحكم.
6. ملاحظات التنفيذ (هل الحكم نهائي/مشمول بالنفاذ المعجل، إيه المطلوب لتنفيذه أو وقفه).
7. الخطوات المقترحة.

أرجع JSON فقط:
{
  "summary": "نص",
  "court": "نص",
  "case_number": "نص",
  "judgment_date": "YYYY-MM-DD أو فاضي",
  "parties": ["اسم - صفة"],
  "ruling": "المنطوق",
  "in_favor": "نص (مثلاً: لصالح المدعي جزئياً)",
  "appeal_route": {"type": "استئناف|نقض|معارضة|اعتراض|التماس|غير قابل للطعن", "period_days": 0, "starts_from": "تاريخ صدور الحكم|تاريخ الإعلان", "legal_basis": "المادة والقانون"},
  "grounds": [{"ground": "سبب الطعن", "explanation": "الشرح من واقع الحكم"}],
  "execution_notes": ["نص"],
  "recommendations": ["نص"],
  "key_dates": [{"date": "YYYY-MM-DD أو فاضي", "title": "عنوان قصير", "detail": "التفاصيل"}]
}`,

  compare: `قارن بين نسختين من نفس العقد/المستند (القديمة والجديدة) من وجهة نظر الطرف اللي بنمثله.

**المطلوب:**
1. كل بند اتغير: قبل وبعد، وأثره علينا (لصالحنا / ضدنا / محايد) مع الشرح.
2. البنود اللي اتضافت والبنود اللي اتشالت وأثرها.
3. توصية: نوافق؟ نفاوض على إيه بالتحديد؟

أرجع JSON فقط:
{
  "summary": "نص",
  "changes": [{"clause": "البند", "before": "نص قبل", "after": "نص بعد", "impact": "لصالحنا|ضدنا|محايد", "explanation": "نص"}],
  "added": ["بند جديد + أثره"],
  "removed": ["بند اتشال + أثره"],
  "recommendations": ["نص"],
  "overall_assessment": "التوصية النهائية"
}`,
};

// ============================================================
// Handlers
// ============================================================

// function declarations (مش const) عشان قايمة routes فوق بتتقري قبل السطور دي
function analyzeContract(ctx) { return runAnalysis(ctx, 'contract'); }
function analyzeCase(ctx) { return runAnalysis(ctx, 'case'); }
function analyzeDocument(ctx) { return runAnalysis(ctx, 'document'); }
function analyzeJudgment(ctx) { return runAnalysis(ctx, 'judgment'); }
function analyzeCompare(ctx) { return runAnalysis(ctx, 'compare'); }

// العقد: نوعه من عنوانه/أوله (عقد عمل ما يتحللش بمهارة التعويض لمجرد إن فيه كلمة «تعويض»)
const CONTRACT_KINDS = [
  [/عقد\s+(?:ال)?عمل|علاق[ةه] عمل|صاحب العمل|العامل/, 'labor'],
  [/عقد\s+(?:ال)?[إا]يجار|المؤجر|المستأجر|القيم[ةه] الإيجاري[ةه]/, 'rent'],
  [/عقد\s+(?:ال)?بيع|البائع|المشتري/, 'sale_validity'],
  [/عقد\s+(?:ال)?(?:شرك[ةه]|توريد|توزيع|وكال[ةه] تجاري[ةه]|امتياز)|الشركاء/, 'commercial'],
];
function contractContext(text) {
  const head = String(text).slice(0, 600);
  const kind = CONTRACT_KINDS.find(([re]) => re.test(head));
  return kind ? { docType: 'عقد', onlyIds: [kind[1]] } : { docType: 'عقد', extraIds: ['contract_rescission'] };
}

// الحكم: مهارة الطعن المناسبة (جنائي/مدني) دايماً معاه عشان نوع الطعن وميعاده ييجوا من المهارة مش من التخمين
const CRIMINAL_JUDGMENT = /المتهم|متهم|النياب[ةه]|جنح|جناي|الحبس|بحبس|السجن|بالسجن|كفال[ةه]|الدعوى الجنائي[ةه]/;
const LEGAL_CONTEXT_TYPES = {
  case: () => ({}),
  judgment: text => ({ docType: 'حكم قضائي', extraIds: [CRIMINAL_JUDGMENT.test(text) ? 'criminal_procedure' : 'appeal_civil'] }),
  contract: text => contractContext(text),
  compare: text => contractContext(text),
};

const TYPE_TITLES = { contract: 'تحليل عقد', case: 'تحليل قضية', document: 'تحليل مستند', judgment: 'تحليل حكم', compare: 'مقارنة نسختين' };

/**
 * قلب التحليل (من غير حفظ ولا صلاحيات) — بيستخدمه runAnalysis ومسار الاختبار dev-eval.
 * القضية والحكم والعقد والمقارنة: مهارة + وضع تشريعي حالي + مواد مركّزة (بدل ما النموذج يخمّن أرقام المواد والمواعيد)
 */
export async function analyzeText(env, { type, text, caseType = '', country = 'EG', route = 'any', masker = null }) {
  let system = localizeLegalPrompt(SYSTEM_PROMPT, country);
  let prompt = `${PROMPTS[type]}\n\nالنص:\n${text}`;
  let ctx = null;
  if (LEGAL_CONTEXT_TYPES[type]) {
    const opts = LEGAL_CONTEXT_TYPES[type](text);
    ctx = await buildLegalContext(env, { caseType: String(caseType || ''), text: text.slice(0, 4000), country, route, masker, ...opts });
    system = localizeLegalPrompt(`${SYSTEM_PROMPT}\n\n${GENERAL_METHOD}${ctx.skillText ? '\n\n' + ctx.skillText : ''}\n\n${STRICT_RULES}`, country);
    prompt = localizeLegalPrompt(`${prompt}\n\nالمواد القانونية من قاعدة البيانات:\n${ctx.articlesText}`, country);
  }
  let { result, provider } = await runJsonPrompt(env, system, prompt, 4500, { route, masker });
  if (ctx) {
    const issues = findOffTopic(result, ctx);
    if (issues.length) {
      ({ result, provider } = await runJsonPrompt(env, system, `${prompt}\n\n${offTopicFeedback(issues)}`, 4500, { route, masker }));
      const left = findOffTopic(result, ctx);
      if (left.length) result._off_topic = left.map(i => i.label);
    }
    result._legal = contextMeta(ctx);
    if (ctx.principles?.length) result._naqd = naqdBrief(ctx.principles);
  }
  return { result, provider };
}

// ============================================================
// قراءة ملفات التحليل على السيرفر: PDF كامل (حتى الممسوح ضوئياً)، صور موبايل لملف القضية، Word
// الصور كلها بتتقري مع بعض في طلب واحد عشان ترتيب الصفحات يفضل صح.
// ============================================================
const MAX_EXTRACT_FILES = 20;
const MAX_EXTRACT_TOTAL = 20 * 1024 * 1024;
const IMAGE_BATCH = 10;
const EXT_MIME = { pdf: 'application/pdf', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', heic: 'image/heic', heif: 'image/heif', txt: 'text/plain' };

async function extractFiles({ env, officeId, request }) {
  const gate = await requireFeature(env, officeId, 'ai');
  if (gate) return cors(gate, env, request);
  const privacy = await requireClientDataAi(env, officeId);
  if (privacy.block) return cors(privacy.block, env, request);
  const strict = privacy.mode === 'strict';

  let form;
  try { form = await request.formData(); } catch { return cors(fail(env, 'ارفع الملفات كـ form-data', 400), env, request); }
  const files = form.getAll('files').filter(f => f && typeof f.arrayBuffer === 'function');
  if (!files.length) return cors(fail(env, 'مفيش ملفات', 400), env, request);
  if (files.length > MAX_EXTRACT_FILES) return cors(fail(env, `الحد الأقصى ${MAX_EXTRACT_FILES} ملف في المرة`, 400), env, request);
  const total = files.reduce((n, f) => n + (f.size || 0), 0);
  if (total > MAX_EXTRACT_TOTAL) return cors(fail(env, 'حجم الملفات أكبر من 20 ميجا — قسّمهم على مرتين', 400), env, request);

  const { text, files: info } = await readUploadedFiles(env, files, { strict });
  return cors(ok(env, { text, files: info, privacy: privacy.mode }), env, request);
}

/** قلب القراءة (من غير صلاحيات) — بيستخدمه extractFiles ومسار الاختبار dev-eval */
export async function readUploadedFiles(env, files, { strict = false } = {}) {
  const items = [];
  for (const f of files) {
    const ext = String(f.name || '').split('.').pop().toLowerCase();
    const mime = EXT_MIME[ext] || f.type || '';
    if (!mime || mime === 'application/msword') { items.push({ name: f.name, error: ext === 'doc' ? 'صيغة .doc القديمة مش مدعومة — احفظه DOCX أو PDF' : 'صيغة مش مدعومة' }); continue; }
    if ((f.size || 0) > MAX_OCR_FILE_BYTES) { items.push({ name: f.name, error: 'الملف أكبر من 15 ميجا' }); continue; }
    items.push({ name: f.name, mime, bytes: new Uint8Array(await f.arrayBuffer()) });
  }

  // الصور مع بعض (بالترتيب) في دفعات، والباقي ملف ملف
  const results = new Array(items.length);
  const images = items.map((it, i) => ({ ...it, i })).filter(it => it.bytes && it.mime.startsWith('image/'));
  const tasks = [];
  if (images.length > 1 && !strict && ocrAvailable(env)) {
    for (let k = 0; k < images.length; k += IMAGE_BATCH) {
      const batch = images.slice(k, k + IMAGE_BATCH);
      tasks.push(() => geminiOcr(env, batch).then(
        ({ text, model }) => batch.forEach((it, j) => { results[it.i] = j === 0 ? { name: batch.map(b => b.name).join('، '), text, method: model } : { name: it.name, merged: true }; }),
        () => Promise.all(batch.map(it => readOne(it).then(r => { results[it.i] = r; }))),
      ));
    }
  }
  const handled = new Set(tasks.length ? images.map(it => it.i) : []);
  async function readOne(it) {
    try {
      if (it.mime === 'text/plain') return { name: it.name, text: new TextDecoder('utf-8').decode(it.bytes), method: 'text' };
      const { text, method } = await readFileText(env, it, { strict });
      return { name: it.name, text, method };
    } catch (e) { console.warn('read file failed:', e.message); return { name: it.name, error: aiUserError(e, 'مقدرناش نقرا الملف ده — جرّب صورة أوضح أو PDF') }; }
  }
  items.forEach((it, i) => {
    if (!it.bytes) { results[i] = { name: it.name, error: it.error }; return; }
    if (!handled.has(i)) tasks.push(() => readOne(it).then(r => { results[i] = r; }));
  });
  // 3 في نفس الوقت كفاية (حصة Gemini المجانية بالدقيقة)
  for (let k = 0; k < tasks.length; k += 3) await Promise.all(tasks.slice(k, k + 3).map(t => t()));

  const parts = results.filter(r => r && !r.merged);
  const text = parts.filter(r => r.text).map(r => parts.length > 1 ? `===== ملف: ${r.name} =====\n${r.text.trim()}` : r.text.trim()).join('\n\n');
  return { text, files: parts.map(r => ({ name: r.name, chars: (r.text || '').length, method: r.method || null, error: r.error || null })) };
}

async function runAnalysis({ env, officeId, userId, request, access, authUser }, type) {
  const gate = await requireFeature(env, officeId, 'ai');
  if (gate) return cors(gate, env, request);

  let b;
  try {
    b = await request.json();
  } catch (e) {
    return cors(fail(env, 'JSON غير صالح', 400), env, request);
  }

  // المقارنة: نسختين؛ الباقي: نص واحد
  let source;
  if (type === 'compare') {
    const a = typeof b?.text_a === 'string' ? b.text_a.trim() : '';
    const c = typeof b?.text_b === 'string' ? b.text_b.trim() : '';
    if (a.length < 30 || c.length < 30) return cors(fail(env, 'حط النسختين (القديمة والجديدة) — كل واحدة 30 حرف على الأقل', 400), env, request);
    const party = String(b.our_party || '').trim().slice(0, 200);
    source = `${party ? `الطرف اللي بنمثله: ${party}\n\n` : ''}===== النسخة القديمة =====\n${a.slice(0, 19000)}\n\n===== النسخة الجديدة =====\n${c.slice(0, 19000)}`;
  } else {
    if (!b) return cors(fail(env, 'حقل "text" مطلوب', 400), env, request);
    source = typeof b.text === 'string' ? b.text.trim() : '';
    // مربوط بقضية → ممكن من غير نص: بنحلل ملف القضية نفسه (بياناتها + الجلسات + مرفقاتها)
    if (source.length < 30 && !toInt(b.case_id)) return cors(fail(env, 'النص قصير جداً — اكتب 30 حرف على الأقل، أو اربط التحليل بقضية عليها مستندات', 400), env, request);
  }

  // ربط بقضية (اختياري): لازم تكون تبع المكتب وفي حدود صلاحية المستخدم
  const caseId = toInt(b.case_id) || null;
  let caseRow = null;
  if (caseId) {
    caseRow = await env.DB.prepare(
      `SELECT c.id, c.case_number, c.court, c.degree, c.case_type, c.status, cl.name AS client_name
       FROM cases c LEFT JOIN clients cl ON cl.id = c.client_id
       WHERE c.id = ? AND c.office_id = ? AND c.deleted_at IS NULL`
    ).bind(caseId, officeId).first();
    if (!caseRow || !(await canAccessCase(env, access, authUser, caseId))) return cors(fail(env, 'القضية مش موجودة', 404), env, request);
  }

  // النص الملصوق ده مستند موكل → موافقة + خصوصية حسب إعداد المكتب
  const privacy = await requireClientDataAi(env, officeId);
  if (privacy.block) return cors(privacy.block, env, request);

  // بيانات القضية المربوطة بتدخل التحليل: لو فيه نص ملصوق → بياناتها والجلسات كخلفية،
  // ولو مفيش → مستنداتها المرفقة هي اللي بتتحلل
  if (caseRow && type !== 'compare') {
    const withDocs = source.length < 30;
    const material = await caseMaterial(env, officeId, caseRow, { withDocs });
    if (withDocs) {
      if (!material.hasContent) return cors(fail(env, material.why, 400), env, request);
      source = material.text;
    } else {
      source = `${material.text}\n\n===== النص المطلوب تحليله =====\n${source}`;
    }
  }

  // ملف القضية كامل (عشرات الصفحات) — Gemini بيستوعب أكتر من كده بكتير
  const MAX_SOURCE = 40000;
  const text = source.slice(0, MAX_SOURCE);
  const truncated = source.length > MAX_SOURCE;

  let result, provider;
  try {
    const masker = createMasker({ names: [...String(b.party_names || '').split(/[,،\n]/), caseRow?.client_name] });
    const country = await officeCountry(env, officeId);
    const route = routeFor(privacy.mode);
    ({ result, provider } = await analyzeText(env, { type, text, caseType: b.case_type || caseRow?.case_type, country, route, masker }));
    const checked = await verifyResult(env, result, { country });
    result = checked.result;
    result._citations = checked.summary;
    result._privacy = { mode: privacy.mode, masked: masker.count };
  } catch (e) {
    console.error('analysis failed:', e.message);
    return cors(fail(env, 'فشل التحليل: ' + aiUserError(e), 503), env, request);
  }
  if (truncated) result._truncated = true;

  const title = result.summary ? String(result.summary).slice(0, 80) : TYPE_TITLES[type] || 'تحليل';
  const insertId = await saveAnalysis(env, {
    officeId, userId, type, title, input: text, result, fileName: b.file_name || null, caseId,
  });

  return cors(ok(env, {
    id: insertId,
    type,
    title,
    result,
    provider,
    case_id: caseId,
    created_at: new Date().toISOString(),
  }), env, request);
}

// بيانات قضية مربوطة بالتحليل الذكي: البيانات الأساسية + الجلسات، ومع withDocs نص المرفقات كمان
export async function caseMaterial(env, officeId, c, { withDocs }) {
  const { results: sessions } = await env.DB.prepare(
    `SELECT session_date, notes FROM sessions WHERE case_id = ? ORDER BY session_date ASC LIMIT 30`
  ).bind(c.id).all();
  const sessionsText = (sessions || []).map(s => `- ${s.session_date}${s.notes ? ': ' + s.notes : ''}`).join('\n');
  const header = `===== بيانات القضية المربوطة =====
- رقم القضية: ${c.case_number || '—'}
- المحكمة: ${c.court || '—'} · الدرجة: ${c.degree || '—'}
- نوع القضية: ${c.case_type || 'غير محدد'} · الحالة: ${c.status || '—'}
- الموكل: ${c.client_name || '—'}${sessionsText ? `\nالجلسات وملاحظاتها:\n${sessionsText}` : ''}`;
  if (!withDocs) return { text: header, hasContent: true };

  const attached = await getCaseDocumentsText(env, { officeId, caseId: c.id });
  const readable = attached.filter(d => d.text);
  const per = readable.length ? Math.floor(38000 / readable.length) : 0;
  const docsText = readable
    .map(d => `===== مستند: ${d.file_name}${d.doc_type ? ' (' + d.doc_type + ')' : ''} =====\n${d.text.slice(0, per)}`)
    .join('\n\n');
  // فحص آلي (من غير ما نعتمد على النموذج): سنين مختلفة بين المستندات = غالباً رقم اتقرا غلط
  // (صورة باهتة: 2026 اتقرت 2016) — النموذج كان بيبني عليها دفع تقادم
  const conflict = yearConflict(readable);
  const why = attached.length
    ? 'مقدرتش أقرا نص مرفقات القضية (' + attached.map(d => `${d.file_name}: ${d.error || 'فاضي'}`).join('، ') + '). ارفع الملف هنا أو الصق النص.'
    : 'القضية دي مفيهاش مستندات مرفوعة — ارفع ملف القضية هنا (PDF/صور/Word) أو الصق النص، أو ارفع المستندات في صفحة القضية.';
  return { text: docsText ? `${header}${conflict ? `\n\n${conflict}` : ''}\n\n${docsText}` : header, hasContent: Boolean(docsText) || sessionsText.length > 60, why };
}

export function yearConflict(docs) {
  const now = new Date().getUTCFullYear();
  const per = docs.map(d => {
    const ys = [...String(d.text).replace(/[٠-٩]/g, c => '٠١٢٣٤٥٦٧٨٩'.indexOf(c)).matchAll(/(?<!\d)(19[89]\d|20\d\d)(?!\d)/g)]
      .map(m => Number(m[1])).filter(y => y <= now + 1);
    return { name: d.file_name, years: [...new Set(ys)] };
  }).filter(d => d.years.length);
  const all = [...new Set(per.flatMap(d => d.years))].sort();
  if (per.length < 2 || all.length < 2 || all[all.length - 1] - all[0] < 1) return '';
  return `⚠️ تنبيه آلي — تعارض في السنين بين المستندات: ${per.map(d => `${d.name}: ${d.years.join('، ')}`).join(' | ')}.
غالباً رقم اتقرا غلط من الصورة. ممنوع تبني أي دفع أو ميعاد (تقادم، مواعيد طعن، سن) على تاريخ متعارض؛ اذكر التعارض في المعلومات الناقصة واطلب مراجعة التاريخ على أصل المحضر.`;
}

// ============================================================
// تحليل قضية محفوظة (زر "تحليل بالذكاء الاصطناعي" في تفاصيل القضية)
// ============================================================
export const CASE_ANALYSIS_PROMPT = `حلل القضية التالية تحليلاً قانونياً استراتيجياً كمحامٍ مصري متخصص، مستخدماً "المهارة القانونية" و"المواد القانونية من قاعدة البيانات" المرفقة.

أرجع JSON فقط بالشكل ده (بالعربية الفصحى، وكل عنصر محدد ومرتبط بوقائع القضية، مش كلام عام):
{
  "summary": "ملخص القضية في 3-4 أسطر",
  "classification": "التكييف القانوني للنزاع",
  "competent_court": "المحكمة المختصة نوعياً ومحلياً ومدى صحة المحكمة الحالية",
  "applicable_laws": [{"law": "اسم القانون", "articles": "أرقام المواد لو موجودة في النصوص المرفقة أو متأكد منها", "relevance": "إزاي بتنطبق"}],
  "strengths": ["نقطة قوة محددة"],
  "weaknesses": ["نقطة ضعف محددة"],
  "formal_defenses": [{"defense": "الدفع الشكلي", "basis": "الأساس القانوني", "applies": "ينطبق/محتمل/لا ينطبق + السبب"}],
  "substantive_defenses": [{"defense": "الدفاع الموضوعي", "basis": "الأساس القانوني"}],
  "opponent_arguments": [{"argument": "دفاع الخصم المتوقع", "response": "الرد عليه"}],
  "evidence_needed": ["دليل أو مستند مطلوب"],
  "deadlines": [{"item": "الإجراء", "period": "الميعاد", "note": "ملاحظة أو (يُراجع النص)"}],
  "next_steps": ["خطوة عملية مرتبة حسب الأولوية"],
  "risks": ["خطر محتمل"],
  "missing_info": ["معلومة ناقصة لازم تتعرف عشان التحليل يبقى أدق"],
  "success_probability": "عالي|متوسط|منخفض",
  "success_reasoning": "سبب التقييم"
}`;

async function analyzeSavedCase({ request, env, officeId, userId, params }) {
  const gate = await requireFeature(env, officeId, 'ai');
  if (gate) return gate;
  const privacy = await requireClientDataAi(env, officeId);
  if (privacy.block) return privacy.block;

  const caseId = toInt(params[0]);
  const c = await env.DB.prepare(
    `SELECT c.*, cl.name AS client_name
     FROM cases c LEFT JOIN clients cl ON cl.id = c.client_id
     WHERE c.id = ? AND c.office_id = ? AND c.deleted_at IS NULL`
  ).bind(caseId, officeId).first();
  if (!c) return fail(env, 'القضية مش موجودة', 404);

  let b = {};
  try { b = await request.json(); } catch {}
  const facts = String(b.facts || '').trim().slice(0, 12000);
  const role = String(b.client_role || '').trim().slice(0, 50);       // مدعي/مدعى عليه/متهم/مجني عليه...
  const opponent = String(b.opponent || '').trim().slice(0, 300);
  const requests = String(b.requests || '').trim().slice(0, 1500);
  const docText = String(b.document_text || '').trim().slice(0, 8000);
  const caseType = String(b.case_type || c.case_type || '').trim();

  const [{ results: sessions }, { results: tasks }, { results: docs }] = await Promise.all([
    env.DB.prepare(`SELECT session_date, notes FROM sessions WHERE case_id = ? ORDER BY session_date ASC LIMIT 30`).bind(caseId).all(),
    env.DB.prepare(`SELECT title, status, due_date FROM tasks WHERE case_id = ? AND office_id = ? LIMIT 20`).bind(caseId, officeId).all(),
    env.DB.prepare(`SELECT file_name, doc_type FROM documents WHERE case_id = ? AND office_id = ? AND deleted_at IS NULL LIMIT 30`).bind(caseId, officeId).all(),
  ]);

  const sessionsText = (sessions || []).map(s => `- ${s.session_date}${s.notes ? ': ' + s.notes : ''}`).join('\n');

  // ✅ مرفقات القضية: بنقرا نصها تلقائياً (كلها افتراضياً، أو اللي المستخدم اختارها)
  const docIds = Array.isArray(b.document_ids) ? b.document_ids : null;
  const attached = b.use_documents === false ? [] : await getCaseDocumentsText(env, { officeId, caseId, ids: docIds });
  const readable = attached.filter(d => d.text);
  const DOCS_BUDGET = 40000;
  const perDoc = readable.length ? Math.floor(DOCS_BUDGET / readable.length) : 0;
  const attachedText = readable
    .map(d => `===== مستند: ${d.file_name}${d.doc_type ? ' (' + d.doc_type + ')' : ''} =====\n${d.text.slice(0, perDoc)}`)
    .join('\n\n');

  if (facts.length < 30 && !sessionsText && docText.length < 30 && !attachedText) {
    const why = attached.length
      ? 'مقدرتش أقرا نص المرفقات (' + attached.map(d => `${d.file_name}: ${d.error || 'فاضي'}`).join('، ') + '). اكتب الوقائع أو الصق النص.'
      : 'القضية مفيهاش مرفقات ولا ملاحظات جلسات — ارفع مستند القضية أو اكتب الوقائع.';
    return fail(env, why, 400);
  }

  const skill = getSkill(caseType);
  const country = await officeCountry(env, officeId);
  const route = routeFor(privacy.mode);
  // أسماء الأطراف اللي بنعرفها بتتخفي قبل ما النص يطلع لأي نموذج
  const masker = createMasker({ names: [c.client_name, ...opponent.split(/[,،\n]/)] });
  // «افهم القضية الأول»: المهارة التفصيلية من نوع القضية والوقائع، ثم مواد مركّزة من قوانينها بس
  const factsForContext = [facts, requests, docText.slice(0, 2000), readable[0]?.text.slice(0, 2000)]
    .filter(Boolean).join('\n').slice(0, 5000);
  const ctx = await buildLegalContext(env, { caseType, text: factsForContext, country, route, masker });

  const caseBlock = `بيانات القضية:
- رقم القضية: ${c.case_number || '—'}
- المحكمة: ${c.court || '—'} · الدرجة: ${c.degree || '—'}
- نوع القضية: ${caseType || 'غير محدد'}
- الحالة: ${c.status || '—'}
- الموكل: ${c.client_name || '—'}${role ? ` (صفته: ${role})` : ''}
- الخصم: ${opponent || 'غير محدد'}

الوقائع كما رواها المحامي:
${facts || '(لم تُكتب وقائع — استخرج الوقائع من مستندات القضية وملاحظات الجلسات أدناه)'}

${requests ? `طلبات الموكل/الطلبات في الدعوى:\n${requests}\n` : ''}
${sessionsText ? `الجلسات وملاحظاتها:\n${sessionsText}\n` : ''}
${(tasks || []).length ? `المهام:\n${tasks.map(t => `- ${t.title} (${t.status || ''})`).join('\n')}\n` : ''}
${(docs || []).length ? `المستندات المرفقة بالملف:\n${docs.map(d => `- ${d.file_name}${d.doc_type ? ' — ' + d.doc_type : ''}`).join('\n')}\n` : ''}
${attachedText ? `نصوص مستندات القضية (مستخرجة من المرفقات — اعتمد عليها في الأسماء والتواريخ والمبالغ والطلبات):\n${attachedText}\n` : ''}
${docText ? `نص مستند لصقه المحامي:\n${docText}\n` : ''}`;

  // المهارة التفصيلية لو اتعرفت، وإلا المهارة العامة لنوع القضية
  const skillText = ctx.playbooks.length ? ctx.skillText : `${ctx.skillText}\n\n${formatSkill(skill)}`;
  const system = localizeLegalPrompt(`${SYSTEM_PROMPT}\n\n${GENERAL_METHOD}\n\n${skillText}\n\n${STRICT_RULES}`, country);
  const prompt = localizeLegalPrompt(`${CASE_ANALYSIS_PROMPT}\n\n${caseBlock}\n\nالمواد القانونية من قاعدة البيانات:\n${ctx.articlesText}`, country);

  let result, provider;
  try {
    ({ result, provider } = await runJsonPrompt(env, system, prompt, 5000, { route, masker }));
    // مراجعة ذاتية: لو الرد خرج عن موضوع القضية (مخدرات في قضية ضرب مثلاً) → إعادة مرة واحدة بتنبيه محدد
    const issues = findOffTopic(result, ctx);
    if (issues.length) {
      ({ result, provider } = await runJsonPrompt(env, system, `${prompt}\n\n${offTopicFeedback(issues)}`, 5000, { route, masker }));
      const left = findOffTopic(result, ctx);
      if (left.length) result._off_topic = left.map(i => i.label);
    }
  } catch (e) {
    console.error('case analysis failed:', e.message);
    return fail(env, 'فشل التحليل: ' + aiUserError(e), 503);
  }

  const checked = await verifyResult(env, result, { country });
  result = checked.result;
  if (ctx.principles?.length) result._naqd = naqdBrief(ctx.principles);

  result._meta = {
    citations: checked.summary,
    privacy: { mode: privacy.mode, masked: masker.count },
    skill: ctx.playbooks[0]?.title || skill.title,
    ...contextMeta(ctx),
    search_method: ctx.method,
    documents: attached.map(d => ({ file_name: d.file_name, read: Boolean(d.text), chars: d.text.length, error: d.error || null })),
  };

  const title = `تحليل قضية ${c.case_number || '#' + caseId}`;
  const id = await saveAnalysis(env, {
    officeId, userId, type: 'case_ai', title, input: caseBlock.slice(0, 20000), result, caseId,
  });

  return ok(env, { id, type: 'case_ai', title, result, provider, created_at: new Date().toISOString() });
}

async function listCaseAnalyses({ env, officeId, params }) {
  const caseId = toInt(params[0]);
  let rows = [];
  try {
    const r = await env.DB.prepare(
      // كل التحليلات المربوطة بالقضية (تحليل القضية نفسه + عقد/حكم/مستند/مقارنة اتربطوا بيها من قسم الذكاء الاصطناعي)
      `SELECT id, type, title, created_at FROM analyses
       WHERE office_id = ? AND (case_id = ? OR (type = 'case_ai' AND file_name = ?))
       ORDER BY id DESC LIMIT 15`
    ).bind(officeId, caseId, `case:${caseId}`).all();
    rows = r.results || [];
  } catch {
    const r = await env.DB.prepare(
      `SELECT id, title, created_at FROM analyses
       WHERE office_id = ? AND type = 'case_ai' AND file_name = ?
       ORDER BY id DESC LIMIT 10`
    ).bind(officeId, `case:${caseId}`).all();
    rows = r.results || [];
  }
  return ok(env, { items: rows });
}

// ============================================================
// History
// ============================================================

async function getHistory({ env, officeId, request }) {
  const r = await env.DB.prepare(
    `SELECT a.id, a.type, a.title, a.created_at, a.case_id, c.case_number FROM analyses a
     LEFT JOIN cases c ON c.id = a.case_id
     WHERE a.office_id = ? AND a.type != 'case_ai' ORDER BY a.id DESC LIMIT 20`
  ).bind(officeId).all();
  return cors(ok(env, { items: r.results || [] }), env, request);
}

async function getHistoryItem({ env, officeId, params, request }) {
  const r = await env.DB.prepare(
    `SELECT * FROM analyses WHERE id = ? AND office_id = ?`
  ).bind(Number(params[0]), officeId).first();
  if (!r) return cors(fail(env, 'مش موجود', 404), env, request);
  let parsed = {};
  try { parsed = JSON.parse(r.result_json || '{}'); } catch {}
  return cors(ok(env, { ...r, result: parsed }), env, request);
}
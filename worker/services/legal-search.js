// worker/services/legal-search.js
// بحث قانوني + توليد مستندات — Vectorize (RAG) + bge-m3 + نماذج مجانية (Groq/Gemini/Workers AI)
import { completeText } from './llm.js';
import { createMasker } from '../lib/redact.js';
import { localizeLegalPrompt } from '../lib/country.js';
import { verifyText, annotate, summarize, summaryText } from '../lib/citations.js';
import { buildLegalContext, STRICT_RULES, findOffTopic, offTopicFeedback, contextMeta } from './legal-context.js';
import { getDrafting } from './legal-playbooks.js';
import { getCaseDocumentsText } from './doc-text.js';

// نوع القضية من سطر «نوع القضية: ...» في بيانات القضية المربوطة بالمستند
const caseTypeFromContext = ctx => ((String(ctx || '').match(/نوع القضية:\s*([^\n]+)/) || [])[1] || '').replace('—', '').trim();

// مراجعة الأسانيد في أي نص طالع من الذكاء الاصطناعي
// المستند بيتعرض ويتطبع كنص عادي — النماذج بترجع Markdown (** و### وخطوط --- و* للنقط)
// فبتظهر للمحامي رموز وشرط جنب بعض. بنحوّلها لنص رسمي نضيف.
export function plainDoc(text) {
  return String(text || '')
    .replace(/^[ \t]*```[a-z]*[ \t]*$/gim, '')
    .replace(/^[ \t]*-{2,}[ \t]*(تنبيه)[ \t]*-{2,}[ \t]*:?[ \t]*$/gm, '$1:')
    // جداول: سطر الفاصل |---|---| يتشال، والصفوف تبقى «خانة — خانة»
    .replace(/^[ \t]*\|?[ \t]*:?-{2,}:?[ \t]*(\|[ \t]*:?-{2,}:?[ \t]*)*\|?[ \t]*$/gm, '')
    .replace(/^[ \t]*\|(.*)\|[ \t]*$/gm, (m, row) => row.split('|').map(c => c.trim()).filter(Boolean).join(' — '))
    .replace(/^[ \t]*([-_*=ـ—–][ \t]*){3,}$/gm, '')
    // شرط متكررة جوه السطر (فراغ يتملي) → نقط زي المستندات الرسمية
    .replace(/[-_ـ]{4,}/g, '..........')
    .replace(/^[ \t]{0,3}#{1,6}[ \t]*/gm, '')
    .replace(/^[ \t]*>[ \t]?/gm, '')
    .replace(/\*\*([^*\n]+?)\*\*/g, '$1')
    .replace(/__([^_\n]+?)__/g, '$1')
    .replace(/^([ \t]*)[*+-][ \t]+/gm, '$1• ')
    .replace(/(\d)[ \t]*\*[ \t]*(\d)/g, '$1 × $2')
    .replace(/\*/g, '')
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

// plain: للمستندات (نص عادي)؛ إجابات البحث بتتعرض Markdown فبتفضل زي ما هي
async function withCitationCheck(env, text, country, { plain = false } = {}) {
  if (plain) text = plainDoc(text);
  try {
    const checks = await verifyText(env, text, { country });
    if (!checks.length) return text;
    const out = annotate(text, checks) + summaryText(summarize(checks));
    return plain ? plainDoc(out) : out;
  } catch (e) {
    console.warn('citation check failed:', e.message);
    return text;
  }
}

const DEFAULT_SYSTEM = `أنت مستشار قانوني مصري خبير، بتفكر زي محامٍ شاطر مش زي روبوت.
- بتحلل النصوص القانونية وتستنتج منها إجابات عملية.
- بتربط المواد القانونية ببعضها لو ده يخدم الإجابة.
- بتبين للمستخدم إيه اللي في صالحه وإيه اللي ضده.
- بترد بالعربية الفصحى الرسمية.
- لا تخترع مواد قانونية غير موجودة في النصوص المرفقة.
- لو النصوص مش كافية، قول "النصوص المتاحة مش كافية" واشرح إيه اللي ناقص.`;

// route/masker: خصوصية بيانات الموكلين (شوف lib/ai-privacy.js). الأسئلة العامة بتتخفي فيها
// الأرقام القومية والتليفونات برضه احتياطياً.
async function callAI(env, prompt, maxTokens = 1500, systemPrompt = null, { route = 'any', masker = createMasker() } = {}) {
  const { text } = await completeText(env, {
    system: systemPrompt || DEFAULT_SYSTEM,
    prompt,
    maxTokens,
    route,
    masker,
  });
  return text;
}

const MAX_ARTICLE_CHARS = 1200;
// المواد الملغاة وغير الرسمية مبتوصلش للذكاء الاصطناعي (migration 051)
const USABLE = `COALESCE(status, 'active') NOT IN ('unofficial', 'repealed')`;
// مادة «يُراجع»: بتوصل مع تنبيه عشان الإجابة متعتمدش عليها كأنها ساري أكيد
const withNote = a => (a && a.status === 'review' && a.status_note
  ? { ...a, article_text: `${a.article_text}\n[⚠️ ${a.status_note}]` } : a);
const trimArticle = t => {
  const s = String(t || '');
  return s.length > MAX_ARTICLE_CHARS ? s.slice(0, MAX_ARTICLE_CHARS) + '…' : s;
};

// بحث نصي احتياطي (لما Vectorize فاضي أو مفيش نتايج) — اختياري مقصور على قوانين معينة
export async function keywordArticles(env, query, lawHints = [], limit = 8, country = 'EG') {
  const words = String(query || '')
    .replace(/[؟?.,،:؛!()"'«»\-]/g, ' ')
    .split(/\s+/)
    .filter(w => w.length > 3)
    .slice(0, 8);
  if (!words.length) return [];

  const wordCond = words.map(() => 'article_text LIKE ?').join(' OR ');
  const binds = words.map(w => `%${w}%`);
  let sql = `SELECT id, law_name, law_number, article_number, article_text, source_url, status, status_note
             FROM law_articles WHERE country = ? AND ${USABLE} AND (${wordCond})`;
  binds.unshift(country === 'SA' ? 'SA' : 'EG');
  if (lawHints.length) {
    sql += ` AND (${lawHints.map(() => 'law_name LIKE ?').join(' OR ')})`;
    binds.push(...lawHints.map(h => `%${h}%`));
  }
  // ترتيب بعدد الكلمات المطابقة
  const score = words.map(() => '(CASE WHEN article_text LIKE ? THEN 1 ELSE 0 END)').join(' + ');
  sql += ` ORDER BY (${score}) DESC LIMIT ?`;
  binds.push(...words.map(w => `%${w}%`), limit);

  try {
    const r = await env.DB.prepare(sql).bind(...binds).all();
    return (r.results || []).map(withNote);
  } catch (e) {
    console.warn('keyword search failed:', e.message);
    return [];
  }
}

// بحث دلالي (Vectorize) مع fallback نصي — بيرجع مواد قانونية مقصوصة الطول
// country: مواد دولة المكتب بس (مصر / السعودية)
export async function findRelevantArticles(env, query, { lawHints = [], topK = 8, country = 'EG' } = {}) {
  const safeQuery = String(query || '').slice(0, 1500);
  const c = country === 'SA' ? 'SA' : 'EG';
  try {
    const emb = await env.AI.run('@cf/baai/bge-m3', { text: [safeQuery] });
    // بنجيب عدد أكبر وبنفلتر بالدولة من الداتابيز (الفهرس فيه المصري والسعودي مع بعض)
    const vr = await env.VECTORIZE.query(emb.data[0], { topK: Math.min(50, topK * 5), returnMetadata: 'none' });
    const ids = (vr.matches || []).filter(m => (m.score ?? 0) >= 0.45).map(m => m.id);
    if (ids.length) {
      const r = await env.DB.prepare(
        `SELECT id, law_name, law_number, article_number, article_text, source_url, status, status_note
         FROM law_articles WHERE country = ? AND ${USABLE} AND id IN (${ids.map(() => '?').join(',')})`
      ).bind(c, ...ids).all();
      const byId = new Map((r.results || []).map(x => [String(x.id), withNote(x)]));
      const rows = ids.map(id => byId.get(String(id))).filter(Boolean).slice(0, topK);
      if (rows.length) return { method: 'vector', articles: rows.map(a => ({ ...a, article_text: trimArticle(a.article_text) })) };
    }
  } catch (e) {
    console.warn('vector search failed:', e.message);
  }
  let rows = await keywordArticles(env, safeQuery, lawHints, topK, c);
  if (!rows.length && lawHints.length) rows = await keywordArticles(env, safeQuery, [], topK, c);
  return { method: 'keyword', articles: rows.map(a => ({ ...a, article_text: trimArticle(a.article_text) })) };
}

export async function legalSearch(env, query, { country = 'EG' } = {}) {
  const safeQuery = String(query).slice(0, 500);

  // المكتب السعودي: نصوص الأنظمة السعودية من القاعدة (أكثر من 340 نظاماً ولائحة سارية من هيئة الخبراء ووزارة العدل وأم القرى)
  if (country === 'SA') {
    try {
      const { articles } = await findRelevantArticles(env, safeQuery, { topK: 8, country: 'SA' });
      if (articles.length) {
        const context = articles
          .map((r, i) => `[${i + 1}] ${r.law_name} (${r.law_number || ''}) — ${r.article_number}:\n${r.article_text}`)
          .join('\n\n');
        const prompt = localizeLegalPrompt(`قدّم استشارة قانونية لزميل.

**السؤال:** ${safeQuery}

**نصوص الأنظمة السعودية المتاحة من القاعدة (منقولة من الجريدة الرسمية):**
${context}

**قواعد صارمة:**
1. استشهد بهذه النصوص بأرقام موادها وأسماء أنظمتها كما هي، ولا تخترع مواد.
2. لو النصوص غير متعلقة بالسؤال أو غير كافية، قل ذلك صراحة في أول سطر، ثم أجب من معرفتك بالأنظمة السعودية مع التنبيه على ضرورة مراجعة النص الرسمي.
3. الترتيب: الإجابة المباشرة، ثم التحليل النظامي، ثم النقاط العملية، ثم المصادر.`, 'SA');
        const answer = await callAI(env, prompt, 1400, localizeLegalPrompt(DEFAULT_SYSTEM, 'SA'));
        return { answer: answer ? await withCitationCheck(env, answer, 'SA') : buildFallbackAnswer(articles), sources: articles };
      }
      // مفيش نصوص قريبة: نجاوب من المعرفة العامة بالأنظمة وننبّه
      const answer = await callAI(env,
        localizeLegalPrompt(`السؤال: ${safeQuery}\n\nجاوب كاستشارة قانونية لزميل: الملخص، ثم التحليل وفق الأنظمة السعودية، ثم التوصيات العملية، ثم الأنظمة والمواد ذات الصلة (لو متأكد منها).`, 'SA'),
        1400, localizeLegalPrompt(DEFAULT_SYSTEM, 'SA'));
      return {
        answer: (answer || 'تعذر الحصول على إجابة الآن، حاول مرة أخرى.') +
          '\n\n---\nℹ️ لم تُوجد نصوص قريبة من السؤال في قاعدة الأنظمة السعودية؛ الإجابة مبنية على المعرفة العامة بالأنظمة، فراجع النص الرسمي قبل الاعتماد عليها.',
        sources: [],
        notice: 'sa_no_match',
      };
    } catch (e) {
      console.error('SA legal search failed:', e.message);
      return { answer: 'تعذر الحصول على إجابة الآن، حاول مرة أخرى.', sources: [] };
    }
  }

  // مصر: «افهم السؤال الأول» — مهارة الموضوع + مواد مركّزة من قوانينه بس + حدود الموضوع
  let ctx;
  try {
    ctx = await buildLegalContext(env, { text: safeQuery, country: 'EG', route: 'any' });
  } catch (e) {
    console.error('legal context failed:', e.message);
    return fallbackSearch(env, safeQuery);
  }
  const results = ctx.articles;

  const prompt = `أنت محامٍ مصري خبير بتقدم استشارة قانونية لزميل.

**السؤال:** ${safeQuery}
${ctx.skillText ? `\n${ctx.skillText}\n` : ''}
**النصوص القانونية المتاحة من قاعدة البيانات:**
${ctx.articlesText}

${STRICT_RULES}

**شكل الإجابة:**
- **الإجابة المباشرة:** جملة أو جملتين.
- **التحليل القانوني:** إزاي النصوص بتنطبق على السؤال.
- **النقاط العملية:** إيه اللي الزميل يعمله (إجراءات، مواعيد، مستندات).
- **المصادر:** أرقام المواد وأسماء القوانين.
لو المتاح مش كافي للإجابة بدقة، قول ده صراحةً في أول سطر وحدد الناقص، ثم أجب بما أنت متأكد منه مع "(يُراجع النص)" بجانب أي رقم مادة غير مرفق.
اكتب بالعربية الفصحى.`;

  try {
    let answer = await callAI(env, prompt, 1400);
    const off = answer ? findOffTopic(answer, ctx) : [];
    if (off.length) answer = (await callAI(env, `${prompt}\n\n${offTopicFeedback(off)}`, 1400)) || answer;
    if (!answer) return { answer: buildFallbackAnswer(results), sources: results, legal: contextMeta(ctx) };
    return { answer: await withCitationCheck(env, answer, country), sources: results, legal: contextMeta(ctx) };
  } catch (e) {
    console.error('AI failed:', e.message);
    return { answer: results.length ? buildFallbackAnswer(results) : 'تعذر الحصول على إجابة الآن، حاول مرة أخرى.', sources: results };
  }
}
async function fallbackSearch(env, query) {
  const words = query.replace(/[؟?.,،:؛!]/g, ' ').split(/\s+/).filter(w => w.length > 2).slice(0, 6);
  if (!words.length) return { answer: 'اكتب سؤال أوضح', sources: [] };
  const conditions = words.map(() => 'article_text LIKE ?').join(' OR ');
  const binds = words.map(w => `%${w}%`);
  const r = await env.DB.prepare(
    `SELECT law_name, law_number, article_number, article_text, source_url, status, status_note
     FROM law_articles WHERE country = 'EG' AND ${USABLE} AND (${conditions}) LIMIT 10`
  ).bind(...binds).all();
  const results = (r.results || []).map(withNote);
  if (!results.length) return { answer: 'مفيش نصوص قانونية تطابق السؤال.', sources: [] };
  const context = results.map((r, i) => `[${i + 1}] ${r.law_name} — ${r.article_number}:\n${r.article_text}`).join('\n\n');
  const prompt = `أنت محامٍ مصري. حلل السؤال ده بناءً على النصوص دي:\n\n${context}\n\nالسؤال: ${query}\n\nجاوب بتحليل قانوني (مش مجرد سرد). لو النصوص مش متعلقة، قول "النصوص مش كافية".`;
  try {
    const answer = await callAI(env, prompt, 1000);
    return { answer: answer ? await withCitationCheck(env, answer, 'EG') : buildFallbackAnswer(results), sources: results };
  } catch {
    return { answer: buildFallbackAnswer(results), sources: results };
  }
}

function buildFallbackAnswer(results) {
  if (!results.length) return 'مفيش نصوص قانونية تطابق السؤال.';
  const lines = [`📚 لقيتلك ${results.length} نص قانوني مرتبط:`];
  lines.push('');
  results.forEach((r, i) => {
    lines.push(`【${i + 1}】 ${r.law_name} — ${r.article_number}`);
    lines.push(r.article_text);
    lines.push('');
  });
  return lines.join('\n');
}

// ============================================================
// دالة البحث في الداتابيز (للاستخدام كأداة في الـ Agent)
// ============================================================
export async function searchLegalDb(env, query, { country = 'EG' } = {}) {
  const safeQuery = String(query).slice(0, 500);

  // مصر: نفس البحث المركّز (مهارة الموضوع بالقواعد بس — من غير نداء ذكاء اصطناعي زيادة جوه المحادثة)
  if (country !== 'SA') {
    const ctx = await buildLegalContext(env, { text: safeQuery, country: 'EG', useAI: false });
    const results = ctx.articles.map(r => ({
      law_name: r.law_name, law_number: r.law_number, article_number: r.article_number, article_text: r.article_text,
    }));
    return {
      source: 'db', method: ctx.method, results, count: results.length,
      // المهارة والوضع التشريعي الحالي بيوصلوا للوكيل عشان مايعتمدش على نص قديم
      guidance: ctx.skillText || undefined,
      message: results.length ? undefined : 'مفيش نصوص مطابقة في قاعدة البيانات — أجب من معرفتك مع "(يُراجع النص)" بجانب أي رقم مادة، أو استخدم search_web',
    };
  }

  const { articles, method } = await findRelevantArticles(env, safeQuery, { topK: 8, country });
  if (!articles.length) {
    return { source: 'db', results: [], message: 'لا توجد مواد مطابقة في قاعدة الأنظمة السعودية — جرّب صياغة أخرى أو اسم النظام' };
  }
  const results = articles.map(r => ({
    law_name: r.law_name,
    law_number: r.law_number,
    article_number: r.article_number,
    article_text: r.article_text,
    source_url: r.source_url,
  }));
  return { source: 'db', method, results, count: results.length };
}

// ============================================================
// توليد المستندات
// ============================================================
export async function generateDocument(env, { doc_type, facts, parties, extra, case_id, officeId, route = 'balanced', country = 'EG' }) {
  // الوقائع ممكن تكون ملف القضية كامل (مقروء من PDF/صور) — مش ملخص بس
  const safeFacts = String(facts || '').trim().slice(0, 20000);
  const safeParties = String(parties || '').trim().slice(0, 800);
  const safeExtra = String(extra || '').trim().slice(0, 3000);
  if (!safeFacts) return { error: 'اكتب الوقائع' };

  let caseContext = '';
  let caseDocs = '';
  // «المتهم: كريم سامي» → الاسم بس هو اللي يتخفى والصفة تفضل ظاهرة للنموذج (عشان يعرف مين مين)
  const knownNames = String(parties || '').split(/[,،\n—–]|\s+ضد\s+|\s+-\s+/)
    .map(n => n.replace(/^[^:]*:\s*/, '').replace(/\([^)]*\)/g, '').trim())
    .filter(n => n.length >= 3);
  if (case_id && officeId) {
    try {
      // ✅ لازم القضية تكون تبع نفس المكتب (منع تسريب بيانات بين المكاتب)
      const c = await env.DB.prepare(
        `SELECT c.case_number, c.court, c.degree, c.case_type, c.status, c.opponent_name, c.client_role, c.subject, c.claim_amount,
                cl.name as client_name
         FROM cases c LEFT JOIN clients cl ON cl.id = c.client_id
         WHERE c.id = ? AND c.office_id = ? AND c.deleted_at IS NULL`
      ).bind(case_id, officeId).first();
      if (c) {
        knownNames.push(c.client_name, c.opponent_name);
        caseContext = `\n\nبيانات القضية:
- رقم القضية: ${c.case_number || '—'}
- المحكمة: ${c.court || '—'}${c.degree ? ' · الدرجة: ' + c.degree : ''}
- نوع القضية: ${c.case_type || '—'}
- الموكل: ${c.client_name || '—'}${c.client_role ? ' (صفته: ' + c.client_role + ')' : ''}
- الخصم: ${c.opponent_name || '—'}${c.subject ? '\n- موضوع الدعوى: ' + c.subject : ''}${c.claim_amount ? '\n- قيمة الدعوى: ' + c.claim_amount : ''}
- الحالة: ${c.status || '—'}`;
      }
      // مستندات القضية المرفوعة (صحف، أحكام، محاضر) — المسودة تتبني على الورق الفعلي مش الملخص بس
      if (c) {
        const docs = (await getCaseDocumentsText(env, { officeId, caseId: case_id, max: 6 })).filter(d => d.text);
        if (docs.length) {
          const per = Math.floor(14000 / docs.length);
          caseDocs = docs.map(d => `===== مستند: ${d.file_name}${d.doc_type ? ' (' + d.doc_type + ')' : ''} =====\n${d.text.slice(0, per)}`).join('\n\n');
        }
      }
    } catch (e) { console.warn('case context failed:', e.message); }
  }

  // بنية كل نوع معروف — أي نوع تاني (المحامي كتبه بنفسه) بيتكتب بالبنية المتعارف عليها لنوعه
  const templates = {
    'إنذار على يد محضر': 'إنذار رسمي على يد محضر يشمل: بيانات الطالب ومحله المختار، المعلن إليه، الوقائع، المطالب المحددة، المهلة، التحذير القانوني',
    'مذكرة دفاع': 'مذكرة دفاع قانونية تشمل: بيانات الدعوى والجلسة، الوقائع، دفوع شكلية، دفوع موضوعية مستندة للنصوص، الطلبات الختامية',
    'صحيفة دعوى': 'صحيفة دعوى تشمل: بيانات المدعي والمدعى عليه، الموضوع، الوقائع، الأسانيد القانونية، الطلبات، التكليف بالحضور',
    'صحيفة استئناف': 'صحيفة استئناف تشمل: بيانات المستأنف والمستأنف ضده، الحكم المستأنف وتاريخه، أسباب الاستئناف (خطأ في تطبيق القانون، فساد الاستدلال، الإخلال بحق الدفاع…)، الطلبات',
    'إنذار رسمي بفسخ عقد': 'إنذار رسمي بفسخ عقد يشمل: بيانات الطرفين، العقد، الإخلال، المهلة، الفسخ والتعويض',
    'إخطار بإنهاء علاقة عمل': 'إخطار بإنهاء علاقة عمل يشمل: البيانات، تاريخ البداية والنهاية، السبب، المستحقات، وفقاً لقانون العمل',
    'توكيل خاص': 'صيغة توكيل خاص تشمل: بيانات الموكل، الوكيل، نطاق التوكيل بدقة، المدة',
    'عقد': 'عقد متكامل يشمل: التمهيد وبيانات الأطراف، محل العقد، الالتزامات، المقابل وطريقة السداد، المدة، الإخلال والفسخ، الشرط الجزائي إن لزم، الاختصاص، التوقيعات',
    'اتفاق صلح': 'اتفاق صلح يشمل: الأطراف، النزاع القائم، التنازلات المتبادلة، المبالغ ومواعيد سدادها، التنازل عن الدعاوى، إلحاق الصلح بمحضر الجلسة',
    'بلاغ للنيابة العامة': 'بلاغ للنيابة العامة يشمل: بيانات المبلغ والمبلغ ضده، الوقائع بالتفصيل والتواريخ، الوصف القانوني للجريمة، الأدلة والشهود، الطلبات',
    'شكوى إدارية': 'شكوى لجهة إدارية تشمل: الجهة، مقدم الشكوى، الوقائع، المخالفة، المستندات، الطلبات',
    'مذكرة جوابية': 'مذكرة جوابية تشمل: بيانات القضية، الرد على دعوى المدعي بنداً بنداً، الدفوع، الطلبات',
    'لائحة اعتراضية': 'لائحة اعتراضية على حكم تشمل: بيانات الحكم المعترض عليه، أسباب الاعتراض بالتفصيل، الطلبات',
  };
  const template = templates[doc_type]
    || (/عقد/.test(doc_type) ? templates['عقد'] : `${doc_type} بالشكل والبنية المتعارف عليها لهذا النوع من المستندات في العمل القانوني`);

  // الوقائع والأطراف بيانات موكلين → إخفاء الأسماء/الأرقام + توجيه حسب خصوصية المكتب
  const masker = createMasker({ names: knownNames });

  // «افهم القضية الأول»: مهارة نوع القضية + مواد مركّزة من قوانينها + مهارة صياغة نوع المستند
  let ctx = null;
  try {
    ctx = await buildLegalContext(env, {
      caseType: caseTypeFromContext(caseContext), text: `${safeFacts}\n${safeExtra}`, docType: doc_type, country, route, masker,
    });
  } catch (e) { console.warn('generate doc context failed:', e.message); }
  const drafting = country === 'SA' ? null : getDrafting(doc_type);
  const articlesBlock = ctx ? `\n\nالمواد القانونية من قاعدة البيانات:\n${ctx.articlesText}` : '';
  const skillBlock = ctx?.skillText ? `\n\n${ctx.skillText}` : '';

  const prompt = `أنت محامٍ مصري بالنقض، معروف بصياغة قوية ومقنعة. اكتب ${doc_type} جاهز للتقديم بالشكل الرسمي المعتمد في مصر، على مستوى أعلى من أي مسودة عامة.

المطلوب: ${template}${drafting ? `\n\nمهارة الصياغة لهذا النوع من المستندات:\n${drafting}` : ''}${caseContext}${skillBlock}${articlesBlock}

الوقائع:
${safeFacts}
${caseDocs ? `\nنصوص مستندات القضية (المصدر الأدق للأسماء والتواريخ والأرقام والمنطوق — اعتمد عليها):\n${caseDocs}\n` : ''}
الأطراف: ${safeParties || '.......................'}

${safeExtra ? 'تفاصيل إضافية:\n' + safeExtra : ''}

${STRICT_RULES}

**معايير الجودة (إلزامية):**
1. استخدم كل التفاصيل الفعلية من الوقائع والمستندات: الأسماء، أرقام القضايا، التواريخ، المبالغ، المحكمة. أي بيان ناقص سيبه نقط (.................) ومتخترعوش.
2. احسب المبالغ والمدد بالأرقام لو الوقائع بتسمح (مثلاً: الأجرة المتأخرة = الأجرة الشهرية × عدد الشهور، التعويض = أجر شهرين × سنين الخدمة) واكتبها بالأرقام وبالحروف.
3. القانون الواجب التطبيق صح (ارجع لـ«الوضع التشريعي الحالي»): ممنوع الاستشهاد بقانون ملغى كأنه ساري.
4. كل دفع أو طلب ليه سنده: المادة واسم القانون من المواد المرفقة، وبعده تطبيق السند على الوقائع (مش مجرد نقل نص المادة).
5. في المذكرات والصحف: الدفوع الشكلية قبل الموضوعية، والطلبات الختامية محددة وقابلة للتنفيذ (أصلياً واحتياطياً لو مناسب).
6. صياغة قانونية مصرية رصينة ("وحيث إن…"، "ولما كان ذلك…") من غير حشو ولا تكرار.

اكتب المستند كاملاً بالعربية الفصحى. ابدأ بالعنوان. لا تكتب أي تعليق أو شرح من عندك قبل المستند أو بعده.
الشكل: نص عادي زي المستند المطبوع اللي بيتقدم للمحكمة — ممنوع Markdown (لا ** ولا # ولا خطوط --- ولا * للنقط). العناوين في سطر لوحدها (أولاً: الوقائع)، والدفوع مرقّمة (1- ، 2- ).
في النهاية أضف:
تنبيه:
هذه المسودة أولية ومحتاجة مراجعة محامٍ متخصص.`;

  try {
    // المكتب السعودي: الصيغة والأنظمة السعودية
    // العقود والمذكرات بتطول — 7000 توكن عشان المستند ميتقطعش في النص
    const sys = localizeLegalPrompt(DEFAULT_SYSTEM, country);
    let document = await completeIfCut(env, await callAI(env, localizeLegalPrompt(prompt, country), 7000, sys, { route, masker }), sys, { route, masker, country });
    // مراجعة ذاتية: مستند خرج عن موضوع القضية → إعادة مرة واحدة بتنبيه محدد
    let offTopic = ctx && document ? findOffTopic(document, ctx) : [];
    if (offTopic.length) {
      const again = await callAI(env, localizeLegalPrompt(`${prompt}\n\n${offTopicFeedback(offTopic)}`, country), 7000, sys, { route, masker });
      if (again) { document = again; offTopic = findOffTopic(again, ctx); }
    }
    // مراجعة «محامٍ أول» للمذكرات والصحف والإنذارات والبلاغات: بتشيل الدفوع اللي مش منطبقة وتصحح القانون
    let reviewed = false;
    if (document && country !== 'SA' && REVIEW_TYPES.test(doc_type)) {
      try {
        const raw = await callAI(env, localizeLegalPrompt(reviewPrompt(doc_type, document, { facts: safeFacts, caseDocs, skill: ctx?.skillText, articles: ctx?.articlesText }), country), 7000, sys, { route, masker });
        const fixed = String(raw || '').replace(/^<<<\s*|\s*>>>$/g, '').trim();
        // المراجعة لازم ترجع المستند كامل — لو رجعت حاجة أقصر بكتير أو اتقطعت قبل التنبيه نحتفظ بالأصل
        const complete = ENDS_OK.test(fixed) || !ENDS_OK.test(document.trimEnd());
        if (fixed && complete && fixed.length >= document.length * 0.7 && !(ctx && findOffTopic(fixed, ctx).length > offTopic.length)) {
          document = fixed;
          reviewed = true;
        }
      } catch (e) { console.warn('doc review failed:', e.message); }
    }
    return {
      reviewed,
      document: document ? await withCitationCheck(env, document, country, { plain: true }) : buildTemplateDocument(doc_type, safeFacts, safeParties, safeExtra),
      doc_type,
      generated_at: new Date().toISOString(),
      ...(ctx ? { legal: contextMeta(ctx) } : {}),
      ...(offTopic.length ? { warning: `راجع المستند: فيه إشارة لـ${offTopic.map(i => i.label).join('، ')} مش موجودة في الوقائع` } : {}),
    };
  } catch (e) {
    console.error('generate doc failed:', e.message);
    return {
      document: buildTemplateDocument(doc_type, safeFacts, safeParties, safeExtra),
      doc_type,
      generated_at: new Date().toISOString(),
      note: 'مسودة مبنية على قالب عام',
    };
  }
}

// المستند بيخلص دايماً بسطر «تنبيه» — لو مش موجود يبقى النموذج وقف في النص (حد التوكنز/المزود)،
// فبنطلب تكملة مرة واحدة من آخر كلمة ونلزقها
const ENDS_OK = /تنبيه\s*:?[^]{0,300}$/;
async function completeIfCut(env, doc, sys, { route, masker, country }) {
  if (!doc || doc.length < 400 || ENDS_OK.test(doc.trimEnd())) return doc;
  try {
    const tail = doc.trimEnd();
    const prompt = `المستند القانوني التالي اتقطع قبل ما يخلص. كمّله من آخر كلمة بالظبط لحد النهاية (باقي الدفاع، الطلبات الختامية، والتوقيع)، وبعدها سطر «تنبيه:» وتحته «هذه المسودة أولية ومحتاجة مراجعة محامٍ متخصص.».
اكتب التكملة بس — متكررش أي جزء اتكتب قبل كده، ومتكتبش أي شرح. نص عادي من غير Markdown.
لو المستند كامل فعلاً، اكتب سطر التنبيه بس.

المستند لحد دلوقتي (آخره):
<<<
${tail.slice(-6000)}
>>>`;
    const more = String(await callAI(env, localizeLegalPrompt(prompt, country), 4000, sys, { route, masker }) || '')
      .replace(/^<<<\s*|\s*>>>$/g, '').trim();
    if (!more) return doc;
    return `${tail}${/[.:؛!؟»)]$/.test(tail) ? '\n' : ' '}${more}`;
  } catch (e) {
    console.warn('doc continue failed:', e.message);
    return doc;
  }
}

// المراجعة الذاتية للمستندات اللي بتتقدم لمحكمة/نيابة/خصم
const REVIEW_TYPES = /مذكر|صحيف|دعوى|استئناف|طعن|نقض|إنذار|انذار|بلاغ|شكوى|تظلم|معارض|لائح/;
function reviewPrompt(docType, draft, { facts, caseDocs, skill, articles }) {
  return `أنت محامٍ أول بالنقض بتراجع مسودة «${docType}» كتبها زميل قبل ما تتقدم. مهمتك تطلعها أقوى وأدق، مش تكتب واحدة جديدة.

راجع على الوقائع والمهارة والوضع التشريعي والمواد تحت، وصحّح:
1. احذف أي دفع أو طلب أو حجة مش منطبقة على الوقائع دي، أو المسودة نفسها بتقول إنها لا تنطبق أو "ذُكرت للتمييز".
2. صحح أي خطأ قانوني: قانون ملغى، رقم مادة غلط أو مش متعلق، تكييف غلط، شرط إجرائي مش موجود في القانون (مثلاً: طلب شكوى في جريمة مش من جرائم الشكوى)، أو عبارات قانونية غلط.
3. أي واقعة في صالح الموكل ومش مستغلة (تأخر الإبلاغ، قرابة الشاهد، تناقض التواريخ، نقص المستندات…) حوّلها لدفع أو حجة في مكانها مع سندها.
4. الأسماء والأرقام والتواريخ والمبالغ مطابقة للوقائع؛ والرموز زي [شخص-1] تفضل زي ما هي.
   - أعد حساب كل عملية حسابية بنفسك خطوة خطوة (مثلاً 3 × 8,000 = 24,000) وصحح الرقم والتفقيط بالحروف في كل مكان اتكرر فيه.
   - المدد والتواريخ (مدة الخدمة، آخر ميعاد) احسبها من التواريخ الفعلية.
5. الطلبات الختامية محددة ومتسقة مع الدفوع.
6. حافظ على الشكل الرسمي وعلى كل الأجزاء السليمة؛ متختصرش. نص عادي من غير Markdown (لا ** ولا # ولا خطوط ---).

الوقائع:
${String(facts).slice(0, 8000)}
${caseDocs ? `\nمستندات القضية (مختصر):\n${String(caseDocs).slice(0, 6000)}\n` : ''}
${skill ? `\n${skill}\n` : ''}
المواد:
${String(articles || '').slice(0, 9000)}

المسودة:
<<<
${draft}
>>>

أعد المستند كاملاً بعد التصحيح فقط (من العنوان لحد التنبيه الأخير)، من غير أي شرح أو قائمة بالتعديلات.`;
}

// ============================================================
// أدوات تعديل مسودة موجودة: صياغة أقوى / اختصار / إضافة بند / تعديل حر
// ============================================================
const REFINE = {
  stronger: 'أعد صياغة المستند بلغة قانونية أقوى وأدق: شدّد الالتزامات والجزاءات لصالح موكلنا، وأحكم الصياغة لسد الثغرات، مع الحفاظ على نفس الوقائع والبيانات.',
  shorter: 'اختصر المستند مع الحفاظ على كل العناصر القانونية الجوهرية والبيانات، واحذف التكرار والحشو.',
  formal: 'حسّن الصياغة لتكون بالعربية الفصحى القانونية الرسمية المعتمدة أمام المحاكم، دون تغيير المضمون.',
  clause: 'أضف إلى المستند البند/الجزء المطلوب أدناه في مكانه المناسب مع إعادة ترقيم البنود إن لزم، دون تغيير باقي المستند.',
  custom: 'نفّذ التعديل المطلوب أدناه على المستند، دون تغيير ما لم يُطلب تغييره.',
};

export async function refineDocument(env, { text, action = 'custom', instruction = '', route = 'balanced', country = 'EG' }) {
  const doc = String(text || '').trim().slice(0, 30000);
  if (doc.length < 30) return { error: 'المستند قصير جداً' };
  if (action === 'review') return reviewDocument(env, { doc, title: String(instruction || '').trim().slice(0, 200), route, country });
  const task = REFINE[action] || REFINE.custom;
  const ask = String(instruction || '').trim().slice(0, 800);
  if ((action === 'clause' || action === 'custom') && !ask) return { error: 'اكتب المطلوب' };
  const prompt = `${task}${ask ? '\n\nالمطلوب: ' + ask : ''}

المستند:
<<<
${doc}
>>>

أعد المستند كاملاً بعد التعديل فقط، بدون أي شرح أو تعليق قبله أو بعده.`;
  const masker = createMasker();
  const out = await callAI(env, localizeLegalPrompt(prompt, country), 8000, localizeLegalPrompt(DEFAULT_SYSTEM, country), { route, masker });
  if (!out) return { error: 'الذكاء الاصطناعي مش متاح دلوقتي — جرّب تاني بعد دقيقة' };
  return { document: await withCitationCheck(env, out.replace(/^<<<\s*|\s*>>>$/g, '').trim(), country, { plain: true }) };
}

// مراجعة صيغة متملية: ملاحظات مرقمة بس (مش بيرجّع المستند)، والأسانيد بتتراجع على المكتبة
async function reviewDocument(env, { doc, title, route, country }) {
  const prompt = `أنت محامٍ خبير تراجع مسودة «${title || 'مستند قانوني'}» قبل تقديمها.
اكتب ملاحظات مرقمة ومختصرة فقط، في هذه العناوين:
1) بيانات ناقصة أو خانات فاضية (النقط ........ معناها خانة لم تُملأ).
2) بنود أو طلبات أو دفوع مهمة ناقصة.
3) مواعيد أو إجراءات لازم ينتبه لها المحامي.
4) عبارات غامضة أو ممكن تتفسر ضد الموكل.
لا تعيد كتابة المستند. لا تذكر رقم مادة إلا إذا كنت متأكداً منه، واذكر القانون معه.

المستند:
<<<
${doc}
>>>`;
  const masker = createMasker();
  const out = await callAI(env, localizeLegalPrompt(prompt, country), 2500, localizeLegalPrompt(DEFAULT_SYSTEM, country), { route, masker });
  if (!out) return { error: 'الذكاء الاصطناعي مش متاح دلوقتي — جرّب تاني بعد دقيقة' };
  return { review: await withCitationCheck(env, out.trim(), country, { plain: true }) };
}

function buildTemplateDocument(doc_type, facts, parties, extra) {
  const date = new Date().toLocaleDateString('ar-EG', { year: 'numeric', month: 'long', day: 'numeric' });
  return `${doc_type}

التاريخ: ${date}

الأطراف: ${parties || '.......................'}

الوقائع:
${facts}

${extra ? 'تفاصيل إضافية:\n' + extra + '\n' : ''}
.......................
.......................

تنبيه:
هذه المسودة أولية ومحتاجة مراجعة محامٍ متخصص.`;
}
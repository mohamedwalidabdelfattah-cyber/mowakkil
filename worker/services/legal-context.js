// worker/services/legal-context.js
// «افهم القضية الأول وبعدين دوّر»: بيحدد المهارة التفصيلية (legal-playbooks.js) من نوع القضية
// والوقائع، وبيجيب المواد الأساسية بأرقامها + بحث دلالي مقفول على قوانين المهارة بس،
// وبيبني تعليمات الموديل، وبعد الرد بيتأكد إنه ما خرجش عن موضوع القضية.
//
// الهدف: «جنحة ضرب» متتحللش بقانون المخدرات لأن البحث جاب مادة مخدرات قريبة في المعنى.

import { normalizeAr } from '../lib/citations.js';
import { chatCompletion } from './llm.js';
import { extractJson } from '../lib/json-extract.js';
import { PLAYBOOKS, LAWS, LEGAL_UPDATES, TOPICS, REVIEWED_AT, getPlaybook } from './legal-playbooks.js';

const USABLE = `COALESCE(status, 'active') NOT IN ('unofficial', 'repealed')`;
const MAX_ARTICLE_CHARS = 1100;

const norm = s => normalizeAr(String(s || '')).toLowerCase();

// كلمة بعد شيل حروف الجر/العطف وأداة التعريف اللي في أولها
const PREFIX = /^(وال|بال|فال|كال|لل|ال|و|ف|ب|ل)(?=[ء-ي]{3,})/;
function tokens(text) {
  return norm(text).split(/[^ء-ي0-9]+/).filter(Boolean).map(w => w.replace(PREFIX, ''));
}

// مطابقة كلمة/عبارة في نص: العبارات (فيها مسافة) بالاحتواء، والكلمة المفردة بالكلمة أو بلواحق قصيرة
function hits(word, textNorm, toks) {
  const w = norm(word);
  if (w.includes(' ')) return textNorm.includes(w);
  if (w.length <= 2) return toks.includes(w);
  return toks.some(t => t === w || (t.startsWith(w) && t.length - w.length <= 2));
}

// أنواع القضايا العامة → فرع (بيرجّح مهارات الفرع ده بس)
const GENERIC_BRANCH = [
  [/جنائي|جنح|جنايات|جنحه|جنايه/, 'criminal'],
  [/مدني|عقود|تعويض/, 'civil'],
  [/احوال شخصيه|اسره/, 'personal'],
  [/عمالي/, 'labor'],
  [/اداري|مجلس الدوله/, 'admin'],
  [/تجاري|اقتصادي/, 'commercial'],
];

/**
 * تحديد المهارات بالقواعد (سريع ومن غير ذكاء اصطناعي).
 * @returns {{ ids: string[], scores: object, branchHint: string|null }}
 */
export function detectPlaybooks({ caseType = '', text = '', docType = '' } = {}) {
  const ct = String(caseType || '').trim();
  const ctn = norm(ct);
  const body = `${ct} ${docType} ${text}`;
  const bodyN = norm(body);
  const toks = tokens(body);
  let branchHint = null;
  for (const [re, b] of GENERIC_BRANCH) if (re.test(ctn)) { branchHint = b; break; }
  // وقائع فيها اتهام ومحضر ونيابة → جنائي حتى لو نوع القضية مش مكتوب
  if (!branchHint && /متهم|اتهام|محضر|النيابه|جنحه|جنايه|المجني عليه|القسم/.test(bodyN)) branchHint = 'criminal';

  const scores = {};
  for (const pb of PLAYBOOKS) {
    let s = 0;
    if (ct && pb.caseTypes.some(t => norm(t) === ctn)) s += 10;
    pb.match.forEach((w, i) => { if (hits(w, bodyN, toks)) s += i === 0 ? 3 : 1; });
    if (s > 0 && branchHint && pb.branch === branchHint) s += 1;
    if (s > 0 && branchHint && pb.branch !== branchHint && !(ct && pb.caseTypes.some(t => norm(t) === ctn))) s -= 2;
    if (s > 0) scores[pb.id] = s;
  }
  const ranked = Object.entries(scores).sort((a, b) => b[1] - a[1]);
  const ids = [];
  if (ranked.length && ranked[0][1] >= 2) {
    ids.push(ranked[0][0]);
    // مهارة تانية لو القضية فيها جريمتين/موضوعين بوضوح (ضرب + سرقة مثلاً)
    if (ranked[1] && ranked[1][1] >= 3 && ranked[1][1] >= ranked[0][1] * 0.5) ids.push(ranked[1][0]);
  }
  return { ids, scores, branchHint };
}

// تصنيف بالذكاء الاصطناعي لما القواعد متعرفش (وقائع مكتوبة بأسلوب مختلف)
async function classifyWithAI(env, { caseType, text, docType, route, masker }) {
  const list = PLAYBOOKS.map(p => `${p.id}: ${p.title}`).join('\n');
  const prompt = `صنّف القضية التالية (قانون مصري) إلى مهارة واحدة أو اثنتين بالأكثر من القائمة، واقترح 3 جمل بحث قصيرة بالعربية الفصحى تصف الأفعال أو الطلبات القانونية (مثل "الضرب الذي نشأ عنه عجز عن الأشغال الشخصية").
القائمة:
${list}

نوع القضية المكتوب: ${caseType || 'غير محدد'}${docType ? `\nنوع المستند المطلوب: ${docType}` : ''}
الوقائع:
${String(text || '').slice(0, 2500)}

أرجع JSON فقط: {"ids": ["id"], "queries": ["...", "...", "..."]} — لو مفيش مهارة مناسبة رجّع ids فاضية.`;
  try {
    const { message } = await chatCompletion(env, {
      route, masker,
      messages: [{ role: 'user', content: prompt }],
      maxTokens: 400, temperature: 0, timeoutMs: 25000,
    });
    const j = extractJson(message.content || '');
    const ids = (Array.isArray(j?.ids) ? j.ids : []).map(String).filter(id => getPlaybook(id)).slice(0, 2);
    const queries = (Array.isArray(j?.queries) ? j.queries : []).map(q => String(q).slice(0, 200)).filter(Boolean).slice(0, 3);
    return { ids, queries };
  } catch (e) {
    console.warn('playbook classify failed:', e.message);
    return { ids: [], queries: [] };
  }
}

// ---------- جلب المواد ----------
const cleanText = t => String(t || '').replace(/^[\s\-–—_:.()0-9]*(?=[ء-ي])/, '').trim();
const trim = t => { const s = cleanText(t); return s.length > MAX_ARTICLE_CHARS ? s.slice(0, MAX_ARTICLE_CHARS) + '…' : s; };
const withNote = a => (a && a.status === 'review' && a.status_note ? { ...a, article_text: `${a.article_text}\n[⚠️ ${a.status_note}]` } : a);

// المواد الأساسية للمهارة بأرقامها (لو في القاعدة)
async function coreArticles(env, playbooks) {
  const refs = [];
  const seen = new Set();
  for (const pb of playbooks) for (const r of pb.core || []) {
    const k = `${r.law}:${r.n}`;
    if (!seen.has(k) && LAWS[r.law]) { seen.add(k); refs.push(r); }
  }
  if (!refs.length) return [];
  const cond = refs.map(() => '(law_name = ? AND article_number = ?)').join(' OR ');
  const binds = refs.flatMap(r => [LAWS[r.law].db, `المادة ${r.n}`]);
  try {
    const { results } = await env.DB.prepare(
      `SELECT id, law_name, law_number, article_number, article_text, status, status_note
       FROM law_articles WHERE country = 'EG' AND COALESCE(status,'active') != 'repealed' AND (${cond})`
    ).bind(...binds).all();
    // نفس المادة ممكن تكون متخزنة مرتين (نسختين من مصدرين) أو «مكرر» متخزن بنفس الرقم → أطول نص سليم
    const best = new Map();
    for (const row of results || []) {
      const txt = cleanText(row.article_text);
      if (/^مكرر/.test(txt)) continue;
      const k = `${row.law_name}|${row.article_number}`;
      const cur = best.get(k);
      if (!cur || txt.length > cleanText(cur.article_text).length) best.set(k, row);
    }
    return refs
      .map(r => best.get(`${LAWS[r.law].db}|المادة ${r.n}`))
      .filter(Boolean)
      .map(a => ({ ...withNote(a), article_text: trim(a.article_text), core: true }));
  } catch (e) {
    console.warn('core articles failed:', e.message);
    return [];
  }
}

// بحث دلالي بعدة جمل قصيرة، مقفول على قوانين المهارة ودولة المكتب
async function focusedVector(env, queries, { lawNames = [], country = 'EG', topK = 6, minScore = 0.45, exclude = new Set() } = {}) {
  const qs = queries.map(q => String(q || '').trim().slice(0, 400)).filter(Boolean).slice(0, 4);
  if (!qs.length) return [];
  try {
    const emb = await env.AI.run('@cf/baai/bge-m3', { text: qs });
    const lists = await Promise.all((emb.data || []).map(v =>
      env.VECTORIZE.query(v, { topK: 50, returnMetadata: 'none' }).catch(() => ({ matches: [] }))));
    const scoreById = new Map();
    for (const l of lists) for (const m of l.matches || []) {
      if ((m.score ?? 0) < minScore) continue;
      const id = String(m.id);
      if (!scoreById.has(id) || scoreById.get(id) < m.score) scoreById.set(id, m.score);
    }
    // D1 بيقبل 100 متغير بس في الجملة: الأعلى تشابهاً أولاً، ونسيب مكان لأسماء القوانين والدولة
    const ids = [...scoreById.keys()].filter(id => !exclude.has(id))
      .sort((a, b) => scoreById.get(b) - scoreById.get(a))
      .slice(0, Math.max(10, 95 - lawNames.length));
    if (!ids.length) return [];
    let sql = `SELECT id, law_name, law_number, article_number, article_text, status, status_note
               FROM law_articles WHERE country = ? AND ${USABLE} AND id IN (${ids.map(() => '?').join(',')})`;
    const binds = [country === 'SA' ? 'SA' : 'EG', ...ids];
    if (lawNames.length) { sql += ` AND law_name IN (${lawNames.map(() => '?').join(',')})`; binds.push(...lawNames); }
    const { results } = await env.DB.prepare(sql).bind(...binds).all();
    return (results || [])
      .sort((a, b) => scoreById.get(String(b.id)) - scoreById.get(String(a.id)))
      .slice(0, topK)
      .map(a => ({ ...withNote(a), article_text: trim(a.article_text), score: Number(scoreById.get(String(a.id)).toFixed(3)) }));
  } catch (e) {
    console.warn('focused vector failed:', e.message);
    return [];
  }
}

// بحث نصي بيتجاهل الهمزات والتاء المربوطة (نصوص كتير في القاعدة مكتوبة من غير همزات)
const NORM_COL = `replace(replace(replace(replace(replace(article_text,'أ','ا'),'إ','ا'),'آ','ا'),'ة','ه'),'ى','ي')`;
async function keywordFocused(env, queries, { lawNames = [], country = 'EG', limit = 4, exclude = new Set() } = {}) {
  const STOP = new Set(['الذي', 'التي', 'على', 'علي', 'الي', 'إلى', 'من', 'في', 'او', 'أو', 'عن', 'مع', 'كل', 'هذا', 'ذلك']);
  const words = [...new Set(queries.flatMap(q => norm(q).split(/\s+/)))]
    .filter(w => w.length > 3 && !STOP.has(w)).slice(0, 8);
  if (!words.length) return [];
  const score = words.map(() => `(CASE WHEN ${NORM_COL} LIKE ? THEN 1 ELSE 0 END)`).join(' + ');
  let sql = `SELECT id, law_name, law_number, article_number, article_text, status, status_note, (${score}) AS hits
             FROM law_articles WHERE country = ? AND ${USABLE}`;
  const binds = [...words.map(w => `%${w}%`), country === 'SA' ? 'SA' : 'EG'];
  if (lawNames.length) { sql += ` AND law_name IN (${lawNames.map(() => '?').join(',')})`; binds.push(...lawNames); }
  sql += ` ORDER BY hits DESC LIMIT ?`;
  binds.push(limit + exclude.size);
  try {
    const { results } = await env.DB.prepare(sql).bind(...binds).all();
    return (results || [])
      .filter(r => r.hits >= 2 && !exclude.has(String(r.id)))
      .slice(0, limit)
      .map(a => ({ ...withNote(a), article_text: trim(a.article_text) }));
  } catch (e) {
    console.warn('keyword focused failed:', e.message);
    return [];
  }
}

// ---------- بناء التعليمات ----------
function playbookBlock(pb) {
  const lines = [`مهارة: ${pb.title}`];
  const f = (label, v) => { if (v) lines.push(`- ${label}: ${v}`); };
  f('الأركان والعناصر', pb.elements);
  f('العقوبة (بالمسمى الحالي)', pb.penalty);
  f('المحكمة المختصة', pb.court);
  f('دفوع شكلية محتملة', pb.formal);
  f('دفوع ودفاع موضوعي', pb.substantive);
  f('مواعيد حرجة', pb.deadlines);
  f('أدلة ومستندات مطلوبة', pb.evidence);
  return lines.join('\n');
}

export const STRICT_RULES = `قواعد الدقة (إلزامية):
1. التزم بموضوع القضية وفرعها كما تحدده الوقائع والمهارة. أي مادة مرفقة لا تتعلق بوقائع هذه القضية تجاهلها تماماً ولا تذكرها.
2. «الوضع التشريعي الحالي» يتقدم على صياغة المواد المرفقة لو كانت قديمة (مثل الأشغال الشاقة، أو نصاب قديم، أو قانون ملغى).
3. لا تذكر رقم مادة إلا لو كان في المهارة أو المواد المرفقة أو كنت متأكداً منه تماماً؛ وإلا اذكر المبدأ بدون رقم أو اكتب "(يُراجع النص)".
4. أحكام النقض: لو فيه «مبادئ محكمة النقض المرتبطة» في المواد المرفقة ومنها مبدأ متعلق فعلاً بالوقائع، استشهد بيه بمعناه وبرقم الطعن وسنته وتاريخ الجلسة زي ما هم مكتوبين بالظبط (مثلاً: «الطعن رقم 1234 لسنة 85 ق — جلسة 2021-03-10»). ممنوع تخترع أي رقم طعن أو تاريخ مش في القائمة؛ وأي مبدأ من ذاكرتك اكتبه بصيغة "من المقرر في قضاء محكمة النقض أن..." بدون أرقام.
5. لا تُدخل جرائم أو موضوعات غير موجودة في الوقائع (مثلاً لا تتكلم عن مخدرات أو سرقة في قضية ضرب إلا لو مذكورة فعلاً).
6. لو الوقائع ناقصة لتحديد التكييف (مثل مدة العلاج في التقرير الطبي)، اعرض الاحتمالات بشروطها وحدد المعلومة المطلوبة.
7. لا تناقض نفسك: نفس الواقعة لها تكييف واحد في كل أجزاء الرد.
8. المواعيد: اذكر فقط المواعيد الواردة في المهارة أو الوضع التشريعي الحالي أو التي أنت متأكد منها، ولا تخترع مواعيد (مثل مواعيد لتقديم مذكرات أو ردود) غير منصوص عليها.
9. الدفوع والحجج: اذكر بس اللي بينطبق فعلاً على الوقائع دي، مرتب من الأقوى للأضعف. قائمة الدفوع في المهارة اختيارات مش لازم تتذكر كلها — ممنوع تذكر دفع وتقول بعده إنه لا ينطبق.
10. الرموز زي [شخص-1] و[رقم-قومي-1] بيانات حقيقية متخفية: استخدم الرمز نفسه زي ما هو في كل مكان محتاج الاسم أو الرقم (بيرجع للاسم الحقيقي تلقائياً)، ومتكتبش مكانه «(اسم المتهم)» أو نقط.
11. الوقائع والتواريخ والأسماء والأرقام: من النص المرفق بس، زي ما هي حرفياً. أي حاجة مش مكتوبة صراحة (تاريخ الواقعة، نوع المخالفة، صفة شخص) اكتبها «غير ثابت في الأوراق» وحطها في المعلومات الناقصة — ممنوع تستنتجها أو تخمّنها. لو فيه [غير مقروء] أو «قراءة بالنموذج الخفيف» نبّه إن البيان ده محتاج مراجعة على الأصل.
12. لو تاريخ أو رقم في مستند متعارض مع باقي الأوراق (سنة مختلفة عن سنة القضية، رقم قيد مختلف، اسم مكتوب بشكلين) متعتمدهوش: اذكر التعارض صراحةً في المعلومات الناقصة واعتمد اللي متكرر في أكتر من مستند.`;

export function todayLine() {
  const d = new Date(Date.now() + 2 * 3600 * 1000).toISOString().slice(0, 10); // توقيت مصر تقريباً
  return `تاريخ اليوم: ${d} — احسب أي مدة أو ميعاد على أساسه (هل انتهت فعلاً ولا لسه).`;
}

function topicLabels(ids) { return ids.map(t => TOPICS[t]?.label).filter(Boolean); }

/**
 * السياق القانوني الكامل لطلب ذكاء اصطناعي (تحليل/مستند/بحث).
 * @returns {Promise<{country, playbooks, ids, method, articles, coreCount, skillText, articlesText, forbidden, inputNorm}>}
 */
export async function buildLegalContext(env, {
  caseType = '', text = '', docType = '', country = 'EG', route = 'balanced', masker = null,
  useAI = true, extraQueries = [], extraIds = [], onlyIds = null, naqd = true,
} = {}) {
  const c = country === 'SA' ? 'SA' : 'EG';
  const inputNorm = norm(`${caseType} ${text}`);

  // السعودية: المهارات دي مصرية — بحث مركّز بجمل قصيرة بدل النص الطويل
  if (c === 'SA') {
    const qs = [String(text).slice(0, 300), ...extraQueries].filter(Boolean);
    const articles = await focusedVector(env, qs, { country: 'SA', topK: 8, minScore: 0.5 });
    return {
      country: c, playbooks: [], ids: [], method: 'sa_vector', articles, coreCount: 0,
      skillText: todayLine(), articlesText: formatArticles(articles), forbidden: [], inputNorm,
    };
  }

  // onlyIds: نوع الطلب بيحدد المهارة بوضوح (عقد عمل/إيجار…) → من غير تخمين
  const fixed = (onlyIds || []).filter(id => getPlaybook(id));
  let { ids } = fixed.length ? { ids: fixed } : detectPlaybooks({ caseType, text, docType });
  let method = fixed.length ? 'fixed' : ids.length ? 'rules' : 'none';
  let aiQueries = [];
  if (!ids.length && useAI && String(text).trim().length >= 20) {
    const r = await classifyWithAI(env, { caseType, text, docType, route, masker });
    ids = r.ids; aiQueries = r.queries;
    if (ids.length) method = 'ai';
  }
  // مهارة إضافية مفروضة من نوع الطلب (تحليل حكم → مهارة الطعن المدني/الجنائي)
  const forced = extraIds.filter(id => getPlaybook(id) && !ids.includes(id));
  if (forced.length) { ids = [...ids.slice(0, 2), ...forced]; if (method === 'none') method = 'forced'; }
  const playbooks = ids.map(getPlaybook).filter(Boolean);

  // القضايا الجنائية: الإجراءات الجنائية دايماً معاها (المواعيد، الصلح، البطلان، الحبس الاحتياطي)
  const lawKeys = playbooks.flatMap(p => p.branch === 'criminal' ? [...p.lawKeys, 'crimproc'] : p.lawKeys);
  const lawNames = [...new Set(lawKeys.map(k => LAWS[k]?.db).filter(Boolean))];
  const core = await coreArticles(env, playbooks);
  const exclude = new Set(core.map(a => String(a.id)));

  // جمل بحث قصيرة: جمل المهارة + اقتراحات التصنيف + أول جزء من الوقائع
  const factsQuery = String(text).replace(/\s+/g, ' ').trim().slice(0, 300);
  const queries = [...playbooks.flatMap(p => p.queries.slice(0, 2)), ...aiQueries, ...extraQueries, factsQuery].filter(Boolean);
  let extra = [];
  if (playbooks.length && !lawNames.length) {
    extra = []; // مهارة معتمدة على قوانين مش في القاعدة (أحوال شخصية/عمل جديد) → المهارة نفسها هي المرجع
  } else {
    extra = await focusedVector(env, queries, {
      lawNames, country: 'EG', topK: core.length >= 4 ? 3 : (playbooks.length ? 5 : 6), minScore: playbooks.length ? 0.47 : 0.52, exclude,
    });
    if (extra.length < 2 && lawNames.length) {
      const kw = await keywordFocused(env, queries, { lawNames, limit: 3, exclude: new Set([...exclude, ...extra.map(a => String(a.id))]) });
      extra = [...extra, ...kw];
    }
  }
  const articles = [...core, ...extra];

  // الوضع التشريعي الحالي حسب فروع المهارات
  const branches = [...new Set(playbooks.map(p => p.branch))];
  const updates = branches.flatMap(b => LEGAL_UPDATES[b === 'commercial' ? 'civil' : b] || []);
  if (branches.includes('rent') || branches.includes('labor')) updates.push(...LEGAL_UPDATES.civil);
  updates.push(...(LEGAL_UPDATES.general || []));

  // مواضيع ممنوعة: اللي المهارات بتمنعها وماتذكرتش في الوقائع نفسها
  const forbidden = [...new Set(playbooks.flatMap(p => p.forbidTopics || []))]
    .filter(t => TOPICS[t] && !TOPICS[t].re.test(inputNorm))
    // لو مهارتين مختلفتين، أي موضوع مسموح في واحدة منهم ميتمنعش
    .filter(t => playbooks.every(p => (p.forbidTopics || []).includes(t)));

  // تاريخ اليوم: عشان حساب المواعيد و«المدة انتهت ولا لسه» يبقى صح
  const parts = [todayLine()];
  if (playbooks.length) {
    parts.push(`=== المهارة القانونية التفصيلية (مراجَعة ${REVIEWED_AT}) ===\n${playbooks.map(playbookBlock).join('\n\n')}`);
  }
  if (updates.length) parts.push(`=== الوضع التشريعي الحالي (يتقدم على أي نص قديم في المواد المرفقة) ===\n${[...new Set(updates)].map(u => '- ' + u).join('\n')}`);
  if (forbidden.length) parts.push(`=== حدود الموضوع ===\nالوقائع لا تتضمن: ${topicLabels(forbidden).join('، ')} — ممنوع الاستشهاد بها أو بقوانينها في هذه القضية.`);

  // مبادئ النقض المرتبطة بنفس المواد — بتتضاف تحت المواد في كل الطلبات (المحادثة والتحليل والمستندات)
  const principles = naqd ? await naqdForArticles(env, articles) : [];
  const naqdText = formatPrinciples(principles);

  return {
    country: c, playbooks, ids, method, articles, coreCount: core.length,
    skillText: parts.join('\n\n'),
    articlesText: formatArticles(articles) + (naqdText ? '\n\n' + naqdText : ''),
    principles,
    forbidden, inputNorm,
  };
}

// ============================================================
// مبادئ النقض المرتبطة بالمواد اللي اتجابت (من جدول الربط naqd_links — من غير Vectorize خالص)
// القراءة محدودة: لكل مادة (أول 5 بس) لحد 4 صفوف ربط بالفهرس idx_naqd_links_article،
// وبعدين المبادئ بالـ id → أقل من 100 صف للطلب كله.
// ============================================================
const NAQD_ARTICLES = 5, NAQD_PER_ARTICLE = 4, NAQD_MAX = 5, NAQD_CHARS = 600;

export async function naqdForArticles(env, articles) {
  const ids = (articles || []).map(a => Number(a.id)).filter(Boolean).slice(0, NAQD_ARTICLES);
  if (!ids.length || !env.DB) return [];
  try {
    const stmt = env.DB.prepare('SELECT principle_id, article_id, kind FROM naqd_links WHERE article_id = ? LIMIT ?');
    const res = await env.DB.batch(ids.map(id => stmt.bind(id, NAQD_PER_ARTICLE)));
    // بترتيب المواد (أهم مادة الأول)، والمذكورة صراحة في المبدأ قبل اللي مربوطة بالمعنى
    const links = res.flatMap(r => r.results || [])
      .sort((a, b) => ids.indexOf(a.article_id) - ids.indexOf(b.article_id) || (a.kind === 'explicit' ? 0 : 1) - (b.kind === 'explicit' ? 0 : 1));
    const seen = new Set();
    const pick = links.filter(l => !seen.has(l.principle_id) && seen.add(l.principle_id)).slice(0, NAQD_MAX * 2);
    if (!pick.length) return [];
    const { results } = await env.DB.prepare(
      `SELECT p.id, p.ruling_id, p.topic, p.text, r.chamber, r.session_date, r.appeal_numbers, r.judicial_year, r.volume
       FROM naqd_principles p JOIN naqd_rulings r ON r.id = p.ruling_id
       WHERE p.id IN (${pick.map(() => '?').join(',')})
         AND COALESCE(p.status,'review') != 'hidden' AND COALESCE(r.status,'review') != 'hidden'`
    ).bind(...pick.map(l => l.principle_id)).all();
    const byId = new Map((results || []).map(p => [p.id, p]));
    const art = new Map((articles || []).map(a => [Number(a.id), a]));
    return pick.map(l => {
      const p = byId.get(l.principle_id);
      if (!p) return null;
      const a = art.get(l.article_id);
      return { ...p, article: a ? `${a.article_number} — ${a.law_name}` : '' };
    }).filter(Boolean).slice(0, NAQD_MAX);
  } catch (e) {
    console.warn('naqd for articles failed:', e.message);
    return [];
  }
}

export const naqdCite = p => `الطعن رقم ${p.appeal_numbers || '—'} لسنة ${p.judicial_year || '—'} ق${p.session_date ? ' — جلسة ' + p.session_date : ''}`;

export function formatPrinciples(list) {
  if (!list?.length) return '';
  const cut = t => { const s = String(t || '').trim(); return s.length > NAQD_CHARS ? s.slice(0, NAQD_CHARS) + '…' : s; };
  return '=== مبادئ محكمة النقض المرتبطة بالمواد دي (من مجموعات المكتب الفني — مستخرجة آلياً، استشهد بالمتعلق بالوقائع بس) ===\n'
    + list.map((p, i) => `(ن${i + 1}) ${naqdCite(p)}${p.article ? ' · مرتبط بـ: ' + p.article : ''}\n${cut(p.text)}`).join('\n\n');
}

// مختصر يتحفظ مع نتيجة التحليل ويتعرض للمحامي تحت «أحكام نقض مرتبطة»
export const naqdBrief = list => (list || []).map(p => ({
  id: p.id, ruling_id: p.ruling_id, cite: naqdCite(p), topic: p.topic || '', article: p.article || '',
  text: String(p.text || '').trim().slice(0, 450),
}));

export function formatArticles(articles) {
  if (!articles?.length) return '(لم يتم العثور على مواد مطابقة في قاعدة البيانات — اعتمد على المهارة والوضع التشريعي الحالي، واكتب "(يُراجع النص)" بجانب أي رقم مادة لست متأكداً منه)';
  const core = articles.filter(a => a.core);
  const extra = articles.filter(a => !a.core);
  const fmt = (a, i) => `[${i + 1}] ${a.law_name}${a.law_number ? ' (' + a.law_number + ')' : ''} — ${a.article_number}:\n${a.article_text}`;
  const out = [];
  if (core.length) out.push(`المواد الأساسية لهذا النوع من القضايا (من قاعدة البيانات — قد تكون صياغة بعضها قديمة، والعبرة بالوضع التشريعي الحالي):\n${core.map(fmt).join('\n\n')}`);
  if (extra.length) out.push(`مواد إضافية من البحث (قد لا تكون كلها متعلقة — استخدم المتعلق بالوقائع فقط وتجاهل الباقي):\n${extra.map((a, i) => fmt(a, core.length + i)).join('\n\n')}`);
  return out.join('\n\n');
}

/**
 * بعد الرد: هل الموديل استشهد بموضوع/قانون مش في القضية؟
 * @returns {Array<{topic: string, label: string}>}
 */
export function findOffTopic(output, ctx) {
  if (!ctx?.forbidden?.length) return [];
  const o = norm(typeof output === 'string' ? output : JSON.stringify(output || ''));
  return ctx.forbidden.filter(t => TOPICS[t].re.test(o)).map(t => ({ topic: t, label: TOPICS[t].label }));
}

export function offTopicFeedback(issues) {
  return `تنبيه مهم: ردك السابق تضمّن إشارة إلى (${issues.map(i => i.label).join('، ')}) وهي غير موجودة في وقائع هذه القضية. أعد الإجابة كاملة بنفس الشكل المطلوب مع الالتزام بموضوع القضية فقط، وبدون أي إشارة لهذه الموضوعات أو قوانينها.`;
}

// للعرض في _meta / المصادر
export function contextMeta(ctx) {
  return {
    skills: ctx.playbooks.map(p => p.title),
    detection: ctx.method,
    articles_found: ctx.articles.length,
    core_articles: ctx.coreCount,
    sources: ctx.articles.map(a => `${a.law_name} — ${a.article_number}`),
  };
}

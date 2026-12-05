// worker/routes/dev-eval.js
// اختبار جودة الذكاء الاصطناعي (قبل/بعد) — للتطوير بس.
// شغال بس لو AI_EVAL_KEY متحط كـ var وقت التشغيل المحلي (wrangler dev --var AI_EVAL_KEY:...)،
// وفي الإنتاج المتغير مش موجود فالمسار بيرجع 404 كأنه مش موجود. مفيش أي حفظ في قاعدة البيانات.
import { json } from '../lib/response.js';
import { b2Get } from '../lib/b2.js';
import { findRelevantArticles, legalSearch, generateDocument } from '../services/legal-search.js';
import { getSkill, formatSkill, GENERAL_METHOD } from '../services/legal-skills.js';
import { buildLegalContext, STRICT_RULES, findOffTopic, offTopicFeedback, contextMeta } from '../services/legal-context.js';
import { runJsonPrompt, SYSTEM_PROMPT, CASE_ANALYSIS_PROMPT, PROMPTS, analyzeText, readUploadedFiles, caseMaterial } from './analyze.js';
import { verifyResult } from '../lib/citations.js';
import { chatWithAgent } from '../services/agent.js';
import { TOPICS } from '../services/legal-playbooks.js';
import { normalizeAr } from '../lib/citations.js';

export const publicRoutes = [
  { method: 'POST', path: '/api/dev/ai-eval', handler: aiEval },
];

const list = arts => arts.map(a => `${a.law_name} — ${a.article_number}${a.score ? ` (${a.score})` : ''}`);
const topicsIn = (obj, keys) => {
  const t = normalizeAr(JSON.stringify(obj || '')).toLowerCase();
  return keys.filter(k => TOPICS[k]?.re.test(t));
};

async function aiEval({ request, env }) {
  const key = env.AI_EVAL_KEY;
  if (!key || request.headers.get('x-eval-key') !== key) return json({ error: 'Not found' }, 404);
  const b = await request.json();
  const caseType = String(b.caseType || '');
  // ملف مرفوع (للمقارنة بين القراءة والأصل وقت الاختبار)
  if (b.mode === 'doc-file') {
    const d = await env.DB.prepare('SELECT r2_key, mime_type FROM documents WHERE id = ? AND office_id = ?').bind(Number(b.doc_id), Number(b.office_id)).first();
    if (!d) return json({ error: 'not found' }, 404);
    const res = await b2Get(env, d.r2_key);
    return new Response(res.body, { headers: { 'content-type': d.mime_type || 'application/octet-stream' } });
  }
  if (b.mode === 'extract') {
    // ملفات base64: [{name, data}] → نفس قراءة /api/analyze/extract
    const t0 = Date.now();
    const files = (b.files || []).map(f => new File([Uint8Array.from(atob(f.data), c => c.charCodeAt(0))], f.name));
    return json({ ...(await readUploadedFiles(env, files, { strict: !!b.strict })), ms: Date.now() - t0 });
  }
  const facts = String(b.facts || '');
  const route = b.route || 'balanced';
  const mustNot = Array.isArray(b.mustNot) ? b.mustNot : [];
  const out = { name: b.name };

  // البحث القانوني وتوليد المستند (بعد التعديل) — للتجربة السريعة
  if (b.mode === 'search') return json(await legalSearch(env, b.query || facts, { country: 'EG' }));
  // فهرسة مواد اتضافت من سطر الأوامر (wrangler d1) بنطاق ids — نفس شكل reindexLaws في superadmin.js
  if (b.mode === 'index') {
    const from = Number(b.from_id) || 0, to = Number(b.to_id) || 0;
    const { results } = await env.DB.prepare(
      `SELECT id, law_name, article_number, article_text, country FROM law_articles WHERE id BETWEEN ? AND ? ORDER BY id LIMIT 25`
    ).bind(from, to).all();
    if (!results?.length) return json({ done: true, indexed: 0 });
    const emb = await env.AI.run('@cf/baai/bge-m3', { text: results.map(a => `${a.law_name} - ${a.article_number}: ${a.article_text}`.slice(0, 2000)) });
    await env.VECTORIZE.upsert(results.map((a, i) => ({
      id: String(a.id), values: emb.data[i],
      metadata: { law_name: String(a.law_name || '').slice(0, 200), article_number: String(a.article_number || '').slice(0, 100), country: a.country || 'EG' },
    })));
    return json({ indexed: results.length, last_id: results[results.length - 1].id });
  }
  // تحليل نص (عقد/حكم/قضية/مستند) بنفس مسار الإنتاج + مدقق الاستشهادات
  if (b.mode === 'analyze') {
    const t0 = Date.now();
    let text = String(b.text || facts);
    // تحليل مربوط بقضية (نفس مسار /api/analyze/:type مع case_id)
    if (b.case_id) {
      const c = await env.DB.prepare(
        `SELECT c.id, c.case_number, c.court, c.degree, c.case_type, c.status, cl.name AS client_name
         FROM cases c LEFT JOIN clients cl ON cl.id = c.client_id WHERE c.id = ? AND c.office_id = ?`
      ).bind(Number(b.case_id), Number(b.office_id)).first();
      if (!c) return json({ error: 'case not found' }, 404);
      const withDocs = text.trim().length < 30;
      const m = await caseMaterial(env, Number(b.office_id), c, { withDocs });
      if (withDocs && !m.hasContent) return json({ error: m.why });
      text = withDocs ? m.text : `${m.text}\n\n===== النص المطلوب تحليله =====\n${text}`;
      if (b.material_only) return json({ chars: text.length, head: text.slice(0, 1500), ms: Date.now() - t0 });
    }
    const { result, provider } = b.no_context
      ? await runJsonPrompt(env, SYSTEM_PROMPT, `${PROMPTS[b.type]}\n\nالنص:\n${text}`, 3000, { route })
      : await analyzeText(env, { type: b.type || 'case', text, caseType, country: 'EG', route });
    const checked = await verifyResult(env, result, { country: 'EG' });
    return json({ provider, ms: Date.now() - t0, citations: checked.summary, result: checked.result });
  }
  if (b.mode === 'doc') {
    const t0 = Date.now();
    const r = await generateDocument(env, { doc_type: b.doc_type || 'مذكرة دفاع', facts, parties: b.parties || '', extra: b.extra || '', route, country: 'EG' });
    return json({ ...r, ms: Date.now() - t0 });
  }
  // المحادثة (قسم الذكاء الاصطناعي) بنفس مسار الإنتاج — من غير مكتب (مصر) ومن غير حفظ
  if (b.mode === 'chat') {
    const t0 = Date.now();
    const msgs = Array.isArray(b.messages) ? b.messages : [{ role: 'user', content: String(b.question || facts) }];
    const r = await chatWithAgent(env, msgs, null, b.attachment || null, { route });
    return json({ ...r, ms: Date.now() - t0 });
  }

  // قبل: نفس البحث القديم (نص طويل + تلميحات المهارة العامة)
  const skill = getSkill(caseType);
  const oldQ = [caseType, facts].filter(Boolean).join(' ').slice(0, 2500);
  const old = await findRelevantArticles(env, oldQ, { lawHints: skill.lawHints, topK: 8, country: 'EG' });
  out.before = { method: old.method, articles: list(old.articles) };

  // بعد: افهم القضية الأول
  const ctx = await buildLegalContext(env, { caseType, text: facts, country: 'EG', route });
  out.after = { ...contextMeta(ctx), ids: ctx.ids, forbidden: ctx.forbidden, articles: list(ctx.articles) };

  if (b.full) {
    const caseBlock = `بيانات القضية:\n- نوع القضية: ${caseType || 'غير محدد'}\n\nالوقائع كما رواها المحامي:\n${facts}`;
    const t0 = Date.now();
    if (b.old) {
      const oldArts = old.articles.map((a, i) => `[${i + 1}] ${a.law_name} — ${a.article_number}:\n${a.article_text}`).join('\n\n');
      try {
        const r = await runJsonPrompt(env, `${SYSTEM_PROMPT}\n\n${GENERAL_METHOD}\n\n${formatSkill(skill)}`,
          `${CASE_ANALYSIS_PROMPT}\n\n${caseBlock}\n\nالمواد القانونية من قاعدة البيانات:\n${oldArts}`, 4000, { route });
        out.before.provider = r.provider;
        out.before.result = r.result;
        out.before.off_topic = topicsIn(r.result, mustNot);
      } catch (e) { out.before.error = e.message; }
    }
    try {
      const system = `${SYSTEM_PROMPT}\n\n${GENERAL_METHOD}\n\n${ctx.playbooks.length ? ctx.skillText : ctx.skillText + '\n\n' + formatSkill(skill)}\n\n${STRICT_RULES}`;
      const prompt = `${CASE_ANALYSIS_PROMPT}\n\n${caseBlock}\n\nالمواد القانونية من قاعدة البيانات:\n${ctx.articlesText}`;
      let r = await runJsonPrompt(env, system, prompt, 4000, { route });
      const issues = findOffTopic(r.result, ctx);
      out.after.retried = issues.map(i => i.label);
      if (issues.length) r = await runJsonPrompt(env, system, `${prompt}\n\n${offTopicFeedback(issues)}`, 4000, { route });
      out.after.provider = r.provider;
      out.after.result = r.result;
      out.after.off_topic = topicsIn(r.result, mustNot);
    } catch (e) { out.after.error = e.message; }
    out.ms = Date.now() - t0;
  }
  return json(out);
}

// tests/ai-modes.test.js — أوضاع المساعد الجاهزة + الإملاء + سياق القضية
import { describe, it, expect, beforeEach } from 'vitest';
import { env, SELF } from './setup.js';
import { AI_MODES, aiMode, checkModeInput, MODE_FOOTER } from '../web/js/ai-modes.js';
import { modeInstructions, modeArticles, MODE_ARTICLES } from '../worker/services/ai-modes.js';
import { appendDictated, dictationSupported } from '../web/js/dictation.js';
import { buildCaseContext } from '../worker/services/case-context.js';
import { SYSTEM_PROMPT } from '../worker/services/agent.js';

describe('الأوضاع الجاهزة', () => {
  it('ستة أوضاع، وكل وضع ليه تعليمات فيها قواعد الأسانيد', () => {
    expect(AI_MODES.map(m => m.id)).toEqual(['memo', 'summary', 'contract', 'outcome', 'gaps', 'note']);
    for (const m of AI_MODES) {
      const t = modeInstructions(m.id);
      expect(t).toContain('ممنوع تكتب رقم مادة أو رقم طعن من ذاكرتك');
      expect(t).toContain('مفيش سند في قاعدتنا');
    }
    expect(modeInstructions('hack')).toBe('');
    expect(modeInstructions('outcome')).toContain('ممنوع تكتب نسبة مئوية');
    expect(modeInstructions('note')).toContain('ما تضيفش تحليل قانوني');
    expect(modeInstructions('memo')).toContain('متوسّعش معناها');
    expect(MODE_FOOTER).toContain('مسودة استرشادية');
    // الشات العادي: نفس قاعدة السند (سطر واحد زيادة، من غير تغيير في شكل الإجابة)
    expect(SYSTEM_PROMPT).toContain('متنسبش لمادة حكم مش مكتوب فيها');
    expect(SYSTEM_PROMPT).toContain('ممنوع تخترع رقم مادة أو حكم نقض');
  });

  it('كل وضع محتاج إيه قبل الإرسال', () => {
    expect(checkModeInput('nope').ok).toBe(false);
    expect(checkModeInput('summary', { text: '' }).error).toContain('اختار القضية');
    expect(checkModeInput('summary', { hasCase: true }).ok).toBe(true);
    expect(checkModeInput('contract', { text: 'قصير' }).ok).toBe(false);
    expect(checkModeInput('contract', { text: 'قصير', hasAttachment: true }).ok).toBe(true);
    expect(checkModeInput('note', { text: 'كلم الموكل بكرة بخصوص التوكيل والجلسة الجاية' }).ok).toBe(true);
    expect(checkModeInput('memo', { text: '' }).ok).toBe(false);
    expect(checkModeInput('memo', { hasCase: true }).ok).toBe(true);
    expect(checkModeInput('gaps', { text: 'المدعي رفع الدعوى بعد سنتين من تاريخ الحكم الابتدائي' }).ok).toBe(true);
    expect(aiMode('memo').icon).toBe('📝');
  });

  it('الإملاء بيضيف للنص من غير ما يمسحه، ومش مدعوم في بيئة الاختبار', () => {
    expect(appendDictated('', ' أهلاً ')).toBe('أهلاً');
    expect(appendDictated('الجلسة', 'بكرة')).toBe('الجلسة بكرة');
    expect(appendDictated('الجلسة ', 'بكرة')).toBe('الجلسة بكرة');
    expect(appendDictated('نص', '')).toBe('نص');
    expect(dictationSupported()).toBe(false);
  });
});

const SETUP_KEY = 'test-setup-key';
async function makeOffice() {
  const r = await SELF.fetch('https://x/api/auth/setup', {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-setup-key': SETUP_KEY },
    body: JSON.stringify({ office_name: 'مكتب المساعد', email: 'ai@test.com', password: 'password123' }),
  });
  const d = await r.json();
  await env.DB.prepare(`INSERT OR REPLACE INTO subscriptions (office_id, plan, status) VALUES (?, 'pro', 'active')`).bind(d.office_id).run();
  const login = await SELF.fetch('https://x/api/auth/login', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'ai@test.com', password: 'password123' }),
  });
  return { office_id: d.office_id, token: (await login.json()).token };
}
const api = (token, method, path, body) => SELF.fetch('https://x' + path, {
  method, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token }, body: body ? JSON.stringify(body) : undefined,
});

describe('الأوضاع في الـ API', () => {
  beforeEach(() => { env.SETUP_KEY = SETUP_KEY; env.JWT_SECRET = 'test-jwt-secret'; });

  it('وضع غلط أو ناقص بيترفض قبل أي نموذج، ومن غير ما يتحسب من الرصيد؛ وسياق القضية فيه الأحكام', async () => {
    const o = await makeOffice();
    const used = async () => (await env.DB.prepare('SELECT COALESCE(SUM(count),0) AS n FROM ai_usage WHERE office_id = ?').bind(o.office_id).first().catch(() => ({ n: 0 })))?.n || 0;
    const before = await used();
    const msg = t => ({ messages: [{ role: 'user', content: t }] });
    expect((await api(o.token, 'POST', '/api/chat', { ...msg('لخّص'), mode: 'hack' })).status).toBe(400);
    expect((await api(o.token, 'POST', '/api/chat', { ...msg('لخّص القضية دي.'), mode: 'summary' })).status).toBe(400);
    expect((await api(o.token, 'POST', '/api/chat', { ...msg('حلل'), mode: 'contract' })).status).toBe(400);
    const r = await api(o.token, 'POST', '/api/chat', { ...msg('لخص'), mode: 'summary', case_id: 999999 });
    expect(r.status).toBe(404);
    expect(await used()).toBe(before);

    // سياق القضية: الأحكام بتظهر للمساعد
    const kase = (await (await api(o.token, 'POST', '/api/cases', { case_number: '77 لسنة 2026', court: 'محكمة الجيزة' })).json()).id;
    expect((await api(o.token, 'POST', '/api/judgments', { case_id: kase, appeal_type: 'appeal', judgment_date: '2026-11-01', outcome: 'against' })).status).toBe(201);
    const ctx = await buildCaseContext(env, o.office_id, kase);
    expect(ctx.text).toContain('الأحكام:');
    expect(ctx.text).toMatch(/- حكم 2026-11-01 \(ضدنا\) · استئناف: آخر ميعاد 2026-12-\d\d — الميعاد مفتوح/);
    // قضية مكتب تاني: مفيش سياق
    expect(await buildCaseContext(env, o.office_id + 1000, kase)).toBe(null);
  }, 60000);
});

describe('مواد إضافية لوضع تحليل العقد', () => {
  it('بيجيب مواد ضمان العيوب من المدني الساري بس، ومرتبة، ومش للسعودي ولا لباقي الأوضاع', async () => {
    expect(MODE_ARTICLES.contract).toMatchObject({ law: 'القانون المدني', from: 447, to: 455 });
    await env.DB.batch([
      env.DB.prepare("INSERT INTO law_articles (law_name, article_number, article_text, country, status) VALUES ('القانون المدني', 'المادة 452', 'تسقط بالتقادم دعوى الضمان إذا انقضت سنة من وقت تسليم المبيع', 'EG', 'active')"),
      env.DB.prepare("INSERT INTO law_articles (law_name, article_number, article_text, country, status) VALUES ('القانون المدني', 'المادة 447', 'يكون البائع ملزماً بالضمان إذا لم يتوافر في المبيع وقت التسليم الصفات', 'EG', 'active')"),
      env.DB.prepare("INSERT INTO law_articles (law_name, article_number, article_text, country, status) VALUES ('القانون المدني (نسخة قديمة)', 'المادة 448', 'نص قديم ملغي', 'EG', 'repealed')"),
      env.DB.prepare("INSERT INTO law_articles (law_name, article_number, article_text, country, status) VALUES ('القانون المدني', 'المادة 456', 'خارج النطاق', 'EG', 'active')"),
    ]);
    const t = await modeArticles(env, 'contract', 'EG');
    expect(t).toContain('ضمان العيوب الخفية');
    expect(t).toContain('المادة 96 من قانون التجارة عن تأخير البائع في التسليم');
    expect(t.indexOf('المادة 447')).toBeGreaterThan(-1);
    expect(t.indexOf('المادة 447')).toBeLessThan(t.indexOf('المادة 452'));
    expect(t).toContain('بيبطل بس لو البائع تعمّد إخفاء العيب غشاً');
    expect(t).not.toContain('نص قديم ملغي');
    expect(t).not.toContain('خارج النطاق');
    expect(await modeArticles(env, 'contract', 'SA')).toBe('');
    expect(await modeArticles(env, 'memo', 'EG')).toBe('');
    expect(await modeArticles(env, 'bogus', 'EG')).toBe('');
  });
});

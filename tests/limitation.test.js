// tests/limitation.test.js — حاسبة التقادم + متابعات التقادم في الـ API + التنبيهات
import { describe, it, expect, beforeEach } from 'vitest';
import { env, SELF } from './setup.js';
import { computeLimitation, addMonths, limitationLeftLabel, LIMITATION_TYPES, addDays } from '../web/js/limitation.js';
import { checkLimitationDeadlines } from '../worker/services/notification-jobs.js';
import { cairoDay } from '../worker/lib/ai-quota.js';

describe('الشيك: تنبيه إن نص المكتبة قديم', () => {
  it('رجوع حامل الشيك سنة، ومعاه تنبيه بالتعديل', () => {
    const r = computeLimitation({ type: 'cheque-recourse', startDate: '2026-01-10', today: '2026-06-01' });
    expect(r.ok).toBe(true);
    expect(r.months).toBe(12);
    expect(r.warnings.some(w => w.includes('156 لسنة 2004'))).toBe(true);
    expect(computeLimitation({ type: 'cheque-drawee', startDate: '2026-01-10', today: '2026-06-01' }).warnings.some(w => w.includes('156 لسنة 2004'))).toBe(false);
  });
});

describe('حاسبة التقادم', () => {
  it('15 سنة (م 374): اليوم الأول مش بيتحسب والمدة بتكمل بآخر يوم (م 380)', () => {
    const r = computeLimitation({ type: 'general', startDate: '2020-03-10', today: '2035-03-01' });
    expect(r.ok).toBe(true);
    expect(r.deadline).toBe('2035-03-10');
    expect(r.state).toBe('running');
    expect(r.left).toBe(9);
    expect(r.basis).toEqual(['civil', 374]);
    expect(r.steps[0]).toContain('م 380');
  });

  it('المدد: دوري 5، مهنيين 5، سنة، ضرائب 3، تجاري 7، شيك سنة (م 531/1 بعد 156/2004)', () => {
    const d = t => computeLimitation({ type: t, startDate: '2026-01-15' }).deadline;
    expect(d('periodic')).toBe('2031-01-15');
    expect(d('professional')).toBe('2031-01-15');
    expect(d('one-year')).toBe('2027-01-15');
    expect(d('taxes')).toBe('2029-01-15');
    expect(d('commercial')).toBe('2033-01-15');
    expect(d('cheque-recourse')).toBe('2027-01-15');
    expect(d('cheque-drawee')).toBe('2029-01-15');
  });

  it('29 فبراير → آخر فبراير، والشهور بتتقص على آخر الشهر', () => {
    expect(addMonths('2024-02-29', 12)).toBe('2025-02-28');
    expect(addMonths('2026-08-31', 6)).toBe('2027-02-28');
    expect(addMonths('2026-01-31', 1)).toBe('2026-02-28');
  });

  it('سند بالحق (م 379/2) → 15 سنة لأتعاب المهنيين ودين السنة', () => {
    expect(computeLimitation({ type: 'professional', startDate: '2026-01-15', deed: true }).deadline).toBe('2041-01-15');
    expect(computeLimitation({ type: 'one-year', startDate: '2026-01-15', deed: true }).deadline).toBe('2041-01-15');
    // النوع العادي ما بيتأثرش
    expect(computeLimitation({ type: 'tort', startDate: '2026-01-15', deed: true }).months).toBe(36);
  });

  it('الوقف (م 382): الأيام بتتضاف، والفترات المتداخلة ما بتتحسبش مرتين', () => {
    const r = computeLimitation({ type: 'general', startDate: '2020-01-01', suspensions: [
      { kind: 'obstacle', from: '2021-01-01', to: '2021-01-10' }, { kind: 'obstacle', from: '2021-01-05', to: '2021-01-12' }] });
    expect(r.deadline).toBe('2035-01-13'); // 12 يوم
    // فترة وقف بعد التمديد بتتحسب كمان (المدة بتمتد جواها)
    const s = computeLimitation({ type: 'manual', months: 6, startDate: '2026-01-01', suspensions: [
      { kind: 'obstacle', from: '2026-06-25', to: '2026-07-04' }, { kind: 'agent', from: '2026-07-10', to: '2026-07-11' }] });
    // 07-01 + 10 = 07-11 → فترة 10–11 جوه → + 2 = 07-13
    expect(s.deadline).toBe('2026-07-13');
  });

  it('نقص الأهلية والغيبة ما بيوقفوش تقادم 5 سنين أو أقل (م 382/2)', () => {
    const r = computeLimitation({ type: 'periodic', startDate: '2026-01-01', suspensions: [{ kind: 'incapacity', from: '2026-02-01', to: '2026-03-01' }] });
    expect(r.deadline).toBe('2031-01-01');
    expect(r.warnings.some(w => w.includes('382/2'))).toBe(true);
    const g = computeLimitation({ type: 'general', startDate: '2026-01-01', suspensions: [{ kind: 'incapacity', from: '2026-02-01', to: '2026-02-10' }] });
    expect(g.deadline).toBe('2041-01-11');
  });

  it('الانقطاع (م 383–385): إنذار بيبدأ مدة جديدة بنفس المدة؛ ودين السنة بإقرار → 15 سنة', () => {
    expect(computeLimitation({ type: 'periodic', startDate: '2026-01-01', interruptions: [{ kind: 'notice', date: '2028-06-01' }] }).deadline).toBe('2033-06-01');
    expect(computeLimitation({ type: 'one-year', startDate: '2026-01-10', interruptions: [{ kind: 'ack', date: '2026-06-01' }] }).deadline).toBe('2041-06-01');
    // إقرار بعد ما المدة اكتملت ما بيرجّعهاش
    const late = computeLimitation({ type: 'one-year', startDate: '2026-01-10', interruptions: [{ kind: 'ack', date: '2027-02-01' }] });
    expect(late.deadline).toBe('2027-01-10');
    expect(late.warnings.some(w => w.includes('بعد ما التقادم اكتمل'))).toBe(true);
  });

  it('الدعوى بتوقف حساب المدة لحد ما تخلص، والحكم النهائي → 15 سنة (أو 10 في التجاري م 68)', () => {
    const p = computeLimitation({ type: 'general', startDate: '2020-01-01', interruptions: [{ kind: 'claim', date: '2021-01-01' }] });
    expect(p.state).toBe('pending');
    expect(p.deadline).toBe(null);
    expect(limitationLeftLabel(p.state, p.left)).toContain('الدعوى');
    const e = computeLimitation({ type: 'periodic', startDate: '2020-01-01', interruptions: [{ kind: 'claim', date: '2021-01-01', end: '2023-05-01' }] });
    expect(e.deadline).toBe('2028-05-01');
    const j = computeLimitation({ type: 'periodic', startDate: '2020-01-01', interruptions: [{ kind: 'claim', date: '2021-01-01', end: '2023-05-01' }, { kind: 'judgment', date: '2023-05-01' }] });
    expect(j.deadline).toBe('2038-05-01');
    const c = computeLimitation({ type: 'commercial', startDate: '2020-01-01', interruptions: [{ kind: 'judgment', date: '2023-05-01' }] });
    expect(c.deadline).toBe('2033-05-01');
  });

  it('المدتين (م 172): 3 سنين من العلم أو 15 من الواقعة — الأقرب', () => {
    const short = computeLimitation({ type: 'tort', startDate: '2025-01-01', longDate: '2020-06-01' });
    expect(short.deadline).toBe('2028-01-01');
    expect(short.which).toBe('short');
    const long = computeLimitation({ type: 'tort', startDate: '2025-01-01', longDate: '2012-06-01' });
    expect(long.deadline).toBe('2027-06-01');
    expect(long.which).toBe('long');
    expect(long.warnings.some(w => w.includes('172/2'))).toBe(true);
  });

  it('مدخلات غلط مرفوضة، وكل نوع ليه سند (إلا اليدوي)', () => {
    expect(computeLimitation({ type: 'xxx', startDate: '2026-01-01' }).ok).toBe(false);
    expect(computeLimitation({ type: 'general', startDate: '2026-02-30' }).ok).toBe(false);
    expect(computeLimitation({ type: 'manual', startDate: '2026-01-01' }).ok).toBe(false);
    expect(computeLimitation({ type: 'manual', startDate: '2026-01-01', months: 18 }).deadline).toBe('2027-07-01');
    expect(computeLimitation({ type: 'general', startDate: '2026-01-01', suspensions: [{ kind: 'obstacle', from: '2026-03-01', to: '2026-02-01' }] }).ok).toBe(false);
    expect(computeLimitation({ type: 'general', startDate: '2026-01-01', interruptions: [{ kind: 'zzz', date: '2026-03-01' }] }).ok).toBe(false);
    for (const t of LIMITATION_TYPES) expect(t.id === 'manual' ? t.basis : t.basis?.length, t.id).toBe(t.id === 'manual' ? null : 2);
    expect(computeLimitation({ type: 'general', startDate: '2026-01-01' }).warnings.some(w => w.includes('387'))).toBe(true);
  });
});

// ------------------------------------------------------------------ API
const SETUP_KEY = 'test-setup-key';
async function makeOffice() {
  const r = await SELF.fetch('https://x/api/auth/setup', {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-setup-key': SETUP_KEY },
    body: JSON.stringify({ office_name: 'مكتب التقادم', email: 'l@test.com', password: 'password123' }),
  });
  const d = await r.json();
  await env.DB.prepare(`INSERT OR REPLACE INTO subscriptions (office_id, plan, status) VALUES (?, 'pro', 'active')`).bind(d.office_id).run();
  const login = await SELF.fetch('https://x/api/auth/login', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'l@test.com', password: 'password123' }),
  });
  return { office_id: d.office_id, token: (await login.json()).token };
}
const api = (token, method, path, body) => SELF.fetch('https://x' + path, {
  method, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token }, body: body ? JSON.stringify(body) : undefined,
});

describe('متابعات التقادم في الـ API', () => {
  beforeEach(() => { env.SETUP_KEY = SETUP_KEY; env.JWT_SECRET = 'test-jwt-secret'; });

  it('إضافة بتحسب في السيرفر وتعمل مهمة؛ الدعوى بتقفل المهمة وانتهاؤها بيرجّعها؛ والحذف', async () => {
    const o = await makeOffice();
    const cl = await (await api(o.token, 'POST', '/api/clients', { name: 'موكل التقادم', phone: '01011112222' })).json();
    expect(cl.id).toBeGreaterThan(0);

    expect((await api(o.token, 'POST', '/api/limitations', { client_id: cl.id, lim_type: 'general', start_date: '2026-01-01' })).status).toBe(400); // من غير عنوان
    expect((await api(o.token, 'POST', '/api/limitations', { client_id: cl.id, title: 'x', lim_type: 'general', start_date: '2026-02-30' })).status).toBe(400);

    const res = await api(o.token, 'POST', '/api/limitations', { client_id: cl.id, title: 'أتعاب قضية 10', lim_type: 'professional', start_date: '2026-01-15', deadline: '2099-01-01' });
    expect(res.status).toBe(201);
    const l = await res.json();
    expect(l.deadline).toBe('2031-01-15');
    expect((await env.DB.prepare('SELECT due_date, status FROM tasks WHERE id = ?').bind(l.task_id).first()).due_date).toBe('2031-01-15');

    const pv = await (await api(o.token, 'POST', '/api/limitations/preview', { lim_type: 'one-year', start_date: '2026-01-15', deed: true })).json();
    expect(pv.deadline).toBe('2041-01-15');

    // دعوى شغالة → التقادم واقف والمهمة تتقفل
    const p = await (await api(o.token, 'PATCH', `/api/limitations/${l.id}`, { interruptions: [{ kind: 'claim', date: '2027-01-01' }] })).json();
    expect(p.state).toBe('pending');
    expect(p.deadline).toBe(null);
    expect((await env.DB.prepare('SELECT status FROM tasks WHERE id = ?').bind(l.task_id).first()).status).toBe('منجزة');
    // الدعوى خلصت → مدة جديدة والمهمة ترجع مفتوحة
    const back = await (await api(o.token, 'PATCH', `/api/limitations/${l.id}`, { interruptions: [{ kind: 'claim', date: '2027-01-01', end: '2028-03-01' }] })).json();
    expect(back.deadline).toBe('2033-03-01');
    const t = await env.DB.prepare('SELECT status, due_date FROM tasks WHERE id = ?').bind(l.task_id).first();
    expect(t.status).toBe('مفتوحة');
    expect(t.due_date).toBe('2033-03-01');

    const list = await (await api(o.token, 'GET', '/api/limitations')).json();
    expect(list.limitations.length).toBe(1);
    expect(list.limitations[0].client_name).toBe('موكل التقادم');
    expect(list.limitations[0].interruptions[0].end).toBe('2028-03-01');

    expect((await api(o.token, 'DELETE', `/api/limitations/${l.id}`)).status).toBe(200);
    expect((await (await api(o.token, 'GET', '/api/limitations')).json()).limitations.length).toBe(0);
  });

  it('موكل أو قضية مكتب تاني مرفوضين، ومن غير دخول 401', async () => {
    const o = await makeOffice();
    await env.DB.prepare(`INSERT INTO offices (id, name) VALUES (99002, 'مكتب تاني')`).run();
    const oc = await env.DB.prepare(`INSERT INTO clients (office_id, name) VALUES (99002, 'x')`).run();
    const ocs = await env.DB.prepare(`INSERT INTO cases (office_id, case_number) VALUES (99002, 'x')`).run();
    const base = { title: 'x', lim_type: 'general', start_date: '2026-01-01' };
    expect((await api(o.token, 'POST', '/api/limitations', { ...base, client_id: oc.meta.last_row_id })).status).toBe(400);
    expect((await api(o.token, 'POST', '/api/limitations', { ...base, case_id: ocs.meta.last_row_id })).status).toBe(400);
    expect((await SELF.fetch('https://x/api/limitations')).status).toBe(401);
    expect((await SELF.fetch('https://x/api/limitations/preview', { method: 'POST' })).status).toBe(401);
  });

  it('التنبيهات: قبلها بـ 30 و7 ويوم ويومها بس، ومرة واحدة في اليوم، ومش للواقفة أو المقفولة', async () => {
    const o = await makeOffice();
    const today = cairoDay();
    const ins = (deadline, status = 'open', state = 'running') => env.DB.prepare(
      `INSERT INTO limitations (office_id, title, lim_type, months, start_date, deadline, state, status) VALUES (?,?,?,?,?,?,?,?)`
    ).bind(o.office_id, 'حق تجريبي', 'general', 180, '2020-01-01', deadline, state, status).run();
    for (const n of [30, 7, 1, 0]) await ins(addDays(today, n));
    await ins(addDays(today, 5));
    await ins(addDays(today, 7), 'acted');
    await ins(addDays(today, 1), 'open', 'pending');
    expect(await checkLimitationDeadlines(env)).toBe(4);
    expect(await checkLimitationDeadlines(env)).toBe(0);
    const n = await env.DB.prepare(`SELECT title, priority, link FROM notifications WHERE type = 'limitation_deadline' ORDER BY id`).all();
    expect(n.results.length).toBe(4);
    expect(n.results.some(x => x.title.includes('بعد 30 يوم'))).toBe(true);
    expect(n.results.some(x => x.title.includes('النهارده آخر يوم') && x.priority === 'urgent')).toBe(true);
  });
});

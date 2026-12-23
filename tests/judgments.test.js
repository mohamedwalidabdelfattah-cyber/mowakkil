// tests/judgments.test.js — حاسبة مواعيد الطعن + الأحكام في الـ API + التنبيهات
import { describe, it, expect, beforeEach } from 'vitest';
import { env, SELF } from './setup.js';
import { computeDeadline, distanceDays, holidayReason, parseHolidays, leftLabel, APPEAL_TYPES, addDays } from '../web/js/appeal-deadlines.js';
import { checkAppealDeadlines } from '../worker/services/notification-jobs.js';
import { cairoDay } from '../worker/lib/ai-quota.js';

describe('حاسبة مواعيد الطعن', () => {
  it('استئناف 40 يوم: يوم الحكم مش بيتحسب (م 15) — حكم الخميس 1/1/2026 → الثلاثاء 10/2/2026', () => {
    const r = computeDeadline({ type: 'appeal', startDate: '2026-01-01' });
    expect(r.ok).toBe(true);
    expect(r.deadline).toBe('2026-02-10');
    expect(r.extendedBy).toBe(0);
    expect(r.basis).toEqual(['proc', 227]);
  });

  it('لو آخر يوم جمعة يمتد للسبت (م 18)', () => {
    // 2025-11-23 + 40 = 2026-01-02 (جمعة)
    const r = computeDeadline({ type: 'appeal', startDate: '2025-11-23' });
    expect(r.rawDeadline).toBe('2026-01-02');
    expect(r.deadline).toBe('2026-01-03');
    expect(r.extendedBy).toBe(1);
  });

  it('عطلة رسمية ثابتة (7 يناير) + عطلة مضافة بعدها → يمتد لأول يوم عمل', () => {
    // 2025-11-28 + 40 = 2026-01-07 (الأربعاء، عيد الميلاد)
    const r = computeDeadline({ type: 'appeal', startDate: '2025-11-28', holidays: ['2026-01-08'] });
    expect(r.rawDeadline).toBe('2026-01-07');
    // 7 عيد → 8 مضافة → 9 جمعة → 10 السبت
    expect(r.deadline).toBe('2026-01-10');
    expect(r.extendedBy).toBe(3);
  });

  it('الأنواع: مستعجل 15، نقض 60، التماس 40، أمر أداء 10 من الإعلان، إدارية عليا 60', () => {
    expect(computeDeadline({ type: 'appeal-urgent', startDate: '2026-03-01' }).deadline).toBe('2026-03-16');
    expect(computeDeadline({ type: 'cassation', startDate: '2026-03-01' }).deadline).toBe('2026-04-30');
    expect(computeDeadline({ type: 'reconsideration', startDate: '2026-03-01' }).deadline).toBe('2026-04-11'); // 4/10 جمعة
    const po = computeDeadline({ type: 'payment-order', startDate: '2026-03-01' });
    expect(po.deadline).toBe('2026-03-11');
    expect(po.startBasis).toBe('service');
    expect(computeDeadline({ type: 'admin-supreme', startDate: '2026-03-01' }).basis).toEqual(['council', 44]);
  });

  it('النوع اليدوي محتاج عدد أيام، والتواريخ الغلط مرفوضة', () => {
    expect(computeDeadline({ type: 'manual', startDate: '2026-03-01' }).ok).toBe(false);
    expect(computeDeadline({ type: 'manual', startDate: '2026-03-01', days: 10 }).deadline).toBe('2026-03-11');
    expect(computeDeadline({ type: 'appeal', startDate: '2026-02-30' }).ok).toBe(false);
    expect(computeDeadline({ type: 'xxx', startDate: '2026-03-01' }).ok).toBe(false);
  });

  it('ميعاد المسافة (م 16 و17): يوم لكل 50 كم والكسر فوق 30 يوم، بحد أقصى 4؛ الحدود 15؛ الخارج 60', () => {
    expect(distanceDays({ km: 0 })).toBe(0);
    expect(distanceDays({ km: 30 })).toBe(0);
    expect(distanceDays({ km: 31 })).toBe(1);
    expect(distanceDays({ km: 50 })).toBe(1);
    expect(distanceDays({ km: 80 })).toBe(1);
    expect(distanceDays({ km: 81 })).toBe(2);
    expect(distanceDays({ km: 600 })).toBe(4);
    expect(distanceDays({ zone: 'border' })).toBe(15);
    expect(distanceDays({ zone: 'abroad' })).toBe(60);
    const r = computeDeadline({ type: 'appeal', startDate: '2026-01-01', distance: { km: 120 } });
    expect(r.distance).toBe(2);
    expect(r.deadline).toBe('2026-02-12');
  });

  it('مساعدات: عطلات، وتحليل التواريخ، وعدد الأيام الفاضلة', () => {
    expect(holidayReason('2026-01-02')).toBe('الجمعة');
    expect(holidayReason('2027-05-01')).toBe('عيد العمال'); // السبت
    expect(holidayReason('2026-05-02')).toBe(null);
    expect(parseHolidays('2026-04-10، 2026-04-11\n2026-13-01 2026-04-10')).toEqual(['2026-04-10', '2026-04-11']);
    expect(leftLabel(5)).toBe('فاضل 5 يوم');
    expect(leftLabel(0)).toBe('النهارده آخر يوم');
    expect(leftLabel(-2)).toBe('الميعاد فات من 2 يوم');
    expect(computeDeadline({ type: 'appeal', startDate: '2026-01-01', today: '2026-02-05' }).left).toBe(5);
  });

  it('كل نوع ليه سند (إلا اليدوي) وتحذير بداية الميعاد من الإعلان (م 213)', () => {
    for (const t of APPEAL_TYPES) expect(t.id === 'manual' ? t.basis : t.basis?.length, t.id).toBe(t.id === 'manual' ? null : 2);
    const r = computeDeadline({ type: 'appeal', startDate: '2026-01-01' });
    expect(r.warnings.some(w => w.includes('213'))).toBe(true);
    expect(r.steps[0]).toContain('م 15');
  });
});

// ------------------------------------------------------------------ API
const SETUP_KEY = 'test-setup-key';
async function makeOffice() {
  const r = await SELF.fetch('https://x/api/auth/setup', {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-setup-key': SETUP_KEY },
    body: JSON.stringify({ office_name: 'مكتب الأحكام', email: 'j@test.com', password: 'password123' }),
  });
  const d = await r.json();
  await env.DB.prepare(`INSERT OR REPLACE INTO subscriptions (office_id, plan, status) VALUES (?, 'pro', 'active')`).bind(d.office_id).run();
  const login = await SELF.fetch('https://x/api/auth/login', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'j@test.com', password: 'password123' }),
  });
  return { office_id: d.office_id, token: (await login.json()).token };
}
const api = (token, method, path, body) => SELF.fetch('https://x' + path, {
  method, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token }, body: body ? JSON.stringify(body) : undefined,
});

describe('الأحكام في الـ API', () => {
  beforeEach(() => { env.SETUP_KEY = SETUP_KEY; env.JWT_SECRET = 'test-jwt-secret'; });

  it('تسجيل حكم بيحسب الميعاد في السيرفر ويعمل مهمة، والتعديل بيعيد الحساب، والحذف بيقفل المهمة', async () => {
    const o = await makeOffice();
    const c = await (await api(o.token, 'POST', '/api/cases', { case_number: '55 لسنة 2026', court: 'الجيزة' })).json();
    expect(c.id).toBeGreaterThan(0);

    const bad = await api(o.token, 'POST', '/api/judgments', { case_id: c.id, appeal_type: 'appeal', judgment_date: '2026-02-30' });
    expect(bad.status).toBe(400);
    const noServe = await api(o.token, 'POST', '/api/judgments', { case_id: c.id, appeal_type: 'appeal', judgment_date: '2026-01-01', start_basis: 'service' });
    expect(noServe.status).toBe(400);

    // الشاشة ممكن تبعت deadline غلط — السيرفر بيتجاهله ويحسب بنفسه
    const res = await api(o.token, 'POST', '/api/judgments', { case_id: c.id, appeal_type: 'appeal', judgment_date: '2026-01-01', deadline: '2030-01-01', outcome: 'against' });
    expect(res.status).toBe(201);
    const j = await res.json();
    expect(j.deadline).toBe('2026-02-10');
    const task = await env.DB.prepare('SELECT * FROM tasks WHERE id = ?').bind(j.task_id).first();
    expect(task.due_date).toBe('2026-02-10');
    expect(task.case_id).toBe(c.id);

    const pv = await (await api(o.token, 'POST', '/api/judgments/preview', { appeal_type: 'cassation', judgment_date: '2026-03-01' })).json();
    expect(pv.deadline).toBe('2026-04-30');

    const up = await (await api(o.token, 'PATCH', `/api/judgments/${j.id}`, { appeal_type: 'appeal-urgent' })).json();
    expect(up.deadline).toBe('2026-01-17'); // 16 جمعة
    expect((await env.DB.prepare('SELECT due_date FROM tasks WHERE id = ?').bind(j.task_id).first()).due_date).toBe('2026-01-17');

    const filed = await (await api(o.token, 'PATCH', `/api/judgments/${j.id}`, { status: 'filed' })).json();
    expect(filed.status).toBe('filed');
    expect((await env.DB.prepare('SELECT status FROM tasks WHERE id = ?').bind(j.task_id).first()).status).toBe('منجزة');

    const list = await (await api(o.token, 'GET', `/api/judgments?case_id=${c.id}`)).json();
    expect(list.judgments.length).toBe(1);
    expect(list.judgments[0].case_number).toBe('55 لسنة 2026');

    expect((await api(o.token, 'DELETE', `/api/judgments/${j.id}`)).status).toBe(200);
    expect((await (await api(o.token, 'GET', '/api/judgments')).json()).judgments.length).toBe(0);
  });

  it('حكم على قضية مكتب تاني مرفوض، ومن غير دخول 401', async () => {
    const o = await makeOffice();
    await env.DB.prepare(`INSERT INTO offices (id, name) VALUES (99001, 'مكتب تاني')`).run();
    const other = await env.DB.prepare(`INSERT INTO cases (office_id, case_number) VALUES (99001, 'x')`).run();
    const r = await api(o.token, 'POST', '/api/judgments', { case_id: other.meta.last_row_id, appeal_type: 'appeal', judgment_date: '2026-01-01' });
    expect(r.status).toBe(400);
    expect((await SELF.fetch('https://x/api/judgments')).status).toBe(401);
  });

  it('التنبيهات: قبلها بـ 7 و3 ويوم ويومها بس، ومرة واحدة في اليوم', async () => {
    const o = await makeOffice();
    const c = await (await api(o.token, 'POST', '/api/cases', { case_number: '77 لسنة 2026' })).json();
    const today = cairoDay();
    const ins = (deadline, status = 'open') => env.DB.prepare(
      `INSERT INTO judgments (office_id, case_id, judgment_date, appeal_type, days, deadline, status) VALUES (?,?,?,?,?,?,?)`
    ).bind(o.office_id, c.id, '2026-01-01', 'appeal', 40, deadline, status).run();
    for (const n of [7, 3, 1, 0]) await ins(addDays(today, n));
    await ins(addDays(today, 5));            // مش يوم تنبيه
    await ins(addDays(today, 2), 'filed');   // اتقدم خلاص
    expect(await checkAppealDeadlines(env)).toBe(4);
    expect(await checkAppealDeadlines(env)).toBe(0);
    const n = await env.DB.prepare(`SELECT title, priority FROM notifications WHERE type = 'appeal_deadline' ORDER BY id`).all();
    expect(n.results.length).toBe(4);
    expect(n.results.some(x => x.title.includes('النهارده آخر يوم') && x.priority === 'urgent')).toBe(true);
  });
});

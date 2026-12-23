// tests/case-stages.test.js — مراحل القضية (لوحة المراحل) + الفلاتر الذكية + الترتيب بالجلسة الأقرب
import { describe, it, expect, beforeEach } from 'vitest';
import { env, SELF } from './setup.js';
import { caseStage, isStale, matchesSmart, sortByNextSession, groupByStage } from '../web/js/case-stages.js';

describe('المرحلة التلقائية', () => {
  it('اختيار المستخدم يكسب، وغير كده: مؤرشفة ← طعن ← حكم ← متداولة ← تحضير', () => {
    expect(caseStage({ stage: 'execution', status: 'مؤرشفة' })).toEqual({ id: 'execution', auto: false });
    expect(caseStage({ status: 'مؤرشفة' }).id).toBe('closed');
    expect(caseStage({ appeal_filed: 1, open_deadline: '2027-01-01' }).id).toBe('appeal');
    expect(caseStage({ open_deadline: '2027-01-01', next_session: '2027-02-01' }).id).toBe('judgment');
    expect(caseStage({ last_session: '2026-01-01' }).id).toBe('active');
    expect(caseStage({}).id).toBe('prep');
    expect(caseStage({ stage: 'hack' }).auto).toBe(true);
  });

  it('راكدة: مفيش جلسة جاية وآخر جلسة أقدم من 30 يوم (أو مفيش)، والمنتهية مش راكدة', () => {
    const today = '2026-12-23';
    expect(isStale({ last_session: '2026-11-01' }, today)).toBe(true);
    expect(isStale({ last_session: '2026-12-10' }, today)).toBe(false);
    expect(isStale({}, today)).toBe(true);
    expect(isStale({ next_session: '2027-01-05' }, today)).toBe(false);
    expect(isStale({ stage: 'closed' }, today)).toBe(false);
    expect(isStale({ status: 'مؤرشفة' }, today)).toBe(false);
  });

  it('الفلاتر الذكية والترتيب والتوزيع على الأعمدة', () => {
    const t = '2026-12-23';
    expect(matchesSmart({ fees_due: 100 }, 'fees', t)).toBe(true);
    expect(matchesSmart({ fees_due: 0 }, 'fees', t)).toBe(false);
    expect(matchesSmart({ open_deadline: '2027-01-05' }, 'appeal', t)).toBe(true);
    expect(matchesSmart({ open_deadline: '2027-02-05' }, 'appeal', t)).toBe(false);
    expect(matchesSmart({ open_deadline: '2026-12-01' }, 'appeal', t)).toBe(false);
    expect(matchesSmart({ is_mine: 1 }, 'mine', t)).toBe(true);
    const s = sortByNextSession([{ id: 1 }, { id: 2, next_session: '2027-02-01' }, { id: 3, next_session: '2027-01-01' }, { id: 4 }]);
    expect(s.map(x => x.id)).toEqual([3, 2, 4, 1]);
    const g = groupByStage([{ id: 1 }, { id: 2, stage: 'appeal' }, { id: 3, last_session: '2026-01-01' }]);
    expect([g.prep.length, g.appeal.length, g.active.length, g.closed.length]).toEqual([1, 1, 1, 0]);
  });
});

const SETUP_KEY = 'test-setup-key';
async function makeOffice() {
  const r = await SELF.fetch('https://x/api/auth/setup', {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-setup-key': SETUP_KEY },
    body: JSON.stringify({ office_name: 'مكتب المراحل', email: 's@test.com', password: 'password123' }),
  });
  const d = await r.json();
  await env.DB.prepare(`INSERT OR REPLACE INTO subscriptions (office_id, plan, status) VALUES (?, 'pro', 'active')`).bind(d.office_id).run();
  const login = await SELF.fetch('https://x/api/auth/login', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 's@test.com', password: 'password123' }),
  });
  return { office_id: d.office_id, token: (await login.json()).token };
}
const api = (token, method, path, body) => SELF.fetch('https://x' + path, {
  method, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token }, body: body ? JSON.stringify(body) : undefined,
});
const ids = async (o, q) => (await (await api(o.token, 'GET', '/api/cases?' + q)).json()).map(c => c.id);

describe('القضايا: المراحل والفلاتر في الـ API', () => {
  beforeEach(() => { env.SETUP_KEY = SETUP_KEY; env.JWT_SECRET = 'test-jwt-secret'; });

  it('بيانات اللوحة في القايمة، والفلاتر الذكية، والترتيب، وتغيير المرحلة', async () => {
    const o = await makeOffice();
    const mk = async n => (await (await api(o.token, 'POST', '/api/cases', { case_number: n })).json()).id;
    const a = await mk('1 لسنة 2026'); // جلسة جاية + أتعاب
    const b = await mk('2 لسنة 2026'); // آخر جلسة قديمة → راكدة
    const c = await mk('3 لسنة 2026'); // حكم ميعاده قريب
    const d = await mk('4 لسنة 2026'); // مفيش حاجة → راكدة/تحضير
    await env.DB.prepare(`INSERT INTO sessions (case_id, session_date) VALUES (?, date('now', '+10 days')), (?, '2020-01-01'), (?, date('now', '+3 days'))`).bind(a, b, c).run();
    await env.DB.prepare(`INSERT INTO fees (office_id, case_id, amount_due, amount_paid) VALUES (?, ?, 1000, 200)`).bind(o.office_id, a).run();
    await env.DB.prepare(`INSERT INTO judgments (office_id, case_id, judgment_date, appeal_type, days, deadline, status) VALUES (?, ?, date('now', '-30 days'), 'appeal', 40, date('now', '+10 days'), 'open')`).bind(o.office_id, c).run();

    const plain = await (await api(o.token, 'GET', '/api/cases')).json();
    expect('fees_due' in plain[0]).toBe(false); // القايمة العادية زي ما هي
    const list = await (await api(o.token, 'GET', '/api/cases?extra=1')).json();
    const byId = Object.fromEntries(list.map(x => [x.id, x]));
    expect(byId[a].fees_due).toBe(800);
    expect(byId[b].last_session).toBe('2020-01-01');
    expect(byId[c].open_deadline).toBeTruthy();
    expect(byId[a].is_mine).toBe(1);

    expect((await ids(o, 'smart=stale')).sort()).toEqual([b, d].sort());
    expect(await ids(o, 'smart=fees')).toEqual([a]);
    expect(await ids(o, 'smart=appeal')).toEqual([c]);
    expect((await ids(o, 'smart=mine')).length).toBe(4);
    expect(await ids(o, 'sort=next')).toEqual([c, a, d, b]);
    expect(await ids(o, '')).toEqual([d, c, b, a]); // الترتيب الافتراضي زي الأول

    expect((await api(o.token, 'PATCH', `/api/cases/${d}`, { stage: 'hack' })).status).toBe(400);
    expect((await api(o.token, 'PATCH', `/api/cases/${d}`, { stage: 'execution' })).status).toBe(200);
    expect(await ids(o, 'stage=execution')).toEqual([d]);
    expect((await ids(o, 'smart=stale'))).toEqual([b]); // التنفيذ مش راكدة
    expect((await api(o.token, 'PATCH', `/api/cases/${d}`, { stage: null })).status).toBe(200);
    expect((await env.DB.prepare('SELECT stage FROM cases WHERE id = ?').bind(d).first()).stage).toBe(null);
  }, 20000);
});

// tests/audit-integration.test.js — فحص شامل: الأقسام الجديدة شغالة مع بعض، والمكاتب معزولة، والحذف ما بيسيبش بواقي
import { describe, it, expect, beforeEach } from 'vitest';
import { env, SELF } from './setup.js';

const SETUP_KEY = 'test-setup-key';
async function makeOffice() {
  const r = await SELF.fetch('https://x/api/auth/setup', {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-setup-key': SETUP_KEY },
    body: JSON.stringify({ office_name: 'مكتب الفحص', email: 'audit@test.com', password: 'password123' }),
  });
  const d = await r.json();
  await env.DB.prepare(`INSERT OR REPLACE INTO subscriptions (office_id, plan, status) VALUES (?, 'pro', 'active')`).bind(d.office_id).run();
  const login = await SELF.fetch('https://x/api/auth/login', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'audit@test.com', password: 'password123' }),
  });
  return { office_id: d.office_id, token: (await login.json()).token };
}
const api = (token, method, path, body) => SELF.fetch('https://x' + path, {
  method, headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) },
  body: body ? JSON.stringify(body) : undefined,
});
const j = async r => r.json();

describe('فحص شامل للأقسام الجديدة مع بعض', () => {
  beforeEach(() => { env.SETUP_KEY = SETUP_KEY; env.JWT_SECRET = 'test-jwt-secret'; });

  it('من غير تسجيل دخول: كل المسارات الجديدة 401', async () => {
    const paths = [
      ['GET', '/api/cases?extra=1'], ['GET', '/api/cases?smart=stale'], ['PATCH', '/api/cases/1'],
      ['GET', '/api/judgments'], ['GET', '/api/limitations'], ['GET', '/api/holidays'],
      ['GET', '/api/poas'], ['POST', '/api/poas'], ['GET', '/api/executions'], ['GET', '/api/service-papers'],
      ['GET', '/api/sessions/roll'], ['POST', '/api/sessions/1/decision'], ['POST', '/api/intake/import'],
    ];
    for (const [m, p] of paths) expect([m, p, (await api(null, m, p, m === 'GET' ? undefined : {})).status]).toEqual([m, p, 401]);
  });

  it('الدورة كلها: قضية ← جلسة ← قرار تأجيل ← رول ← حكم ← طعن، والمكتب التاني معزول، والحذف بينضّف', async () => {
    const o = await makeOffice();
    // مكتب تاني بقضية وموكل وتوكيل
    const other = 99501;
    await env.DB.prepare(`INSERT INTO offices (id, name) VALUES (?, 'مكتب تاني')`).bind(other).run();
    const oc = (await env.DB.prepare(`INSERT INTO clients (office_id, name) VALUES (?, 'موكل غريب') RETURNING id`).bind(other).first()).id;
    const ocase = (await env.DB.prepare(`INSERT INTO cases (office_id, case_number, client_id, status) VALUES (?, '1 لسنة 2026', ?, 'active') RETURNING id`).bind(other, oc).first()).id;
    await env.DB.prepare(`INSERT INTO sessions (case_id, session_date) VALUES (?, '2027-02-01')`).bind(ocase).run();

    const client = (await j(await api(o.token, 'POST', '/api/clients', { name: 'موكل الفحص', phone: '01000000001' }))).id;
    const kase = (await j(await api(o.token, 'POST', '/api/cases', { case_number: '50 لسنة 2026', court: 'محكمة الجيزة — الدائرة 2', client_id: client }))).id;
    const s1 = (await j(await api(o.token, 'POST', '/api/sessions', { case_id: kase, session_date: '2027-01-10', session_time: '09:00' }))).id;

    // القرار: تأجيل ← الجلسة الجاية بتتعمل، والرول بتاعها فيه القضية
    expect((await api(o.token, 'POST', `/api/sessions/${s1}/decision`, { type: 'postponed', next_date: '2027-02-01', notes: 'للإعلان' })).status).toBe(200);
    const roll = await j(await api(o.token, 'GET', '/api/sessions/roll?date=2027-02-01'));
    expect(roll.sessions.map(x => x.case_id)).toEqual([kase]); // قضية المكتب التاني مش ظاهرة
    expect(roll.sessions[0].last_decision).toContain('تأجيل لجلسة 2027-02-01');

    // المكتب التاني: ما يقدرش يسجل قرار ولا يغيّر مرحلة ولا يشوف في الفلاتر
    const oSess = (await env.DB.prepare('SELECT id FROM sessions WHERE case_id = ?').bind(ocase).first()).id;
    expect((await api(o.token, 'POST', `/api/sessions/${oSess}/decision`, { type: 'judgment' })).status).toBe(404);
    expect((await api(o.token, 'PATCH', `/api/cases/${ocase}`, { stage: 'closed' })).status).toBe(404);
    expect((await env.DB.prepare('SELECT stage FROM cases WHERE id = ?').bind(ocase).first()).stage).toBe(null);
    for (const f of ['smart=stale', 'smart=mine', 'extra=1', 'stage=prep', 'sort=next']) {
      const ids = (await j(await api(o.token, 'GET', `/api/cases?${f}`))).map(c => c.id);
      expect([f, ids.includes(ocase)]).toEqual([f, false]);
    }

    // الحكم ← الطعن بيظهر في «طعن قريب» والمرحلة التلقائية حكم
    const today = new Date(Date.now() + 2 * 3600e3 - 32 * 86400e3).toISOString().slice(0, 10); // حكم من 32 يوم ← آخر ميعاد خلال أيام
    expect((await api(o.token, 'POST', '/api/judgments', { case_id: kase, appeal_type: 'appeal', judgment_date: today, outcome: 'against' })).status).toBe(201);
    const appeal = (await j(await api(o.token, 'GET', '/api/cases?smart=appeal'))).map(c => c.id);
    expect(appeal).toEqual([kase]);

    // ورق القضية والموكل
    const poa = (await j(await api(o.token, 'POST', '/api/poas', { client_id: client, poa_number: '12 أ', expiry_date: '2027-06-01' }))).id;
    const ex = (await j(await api(o.token, 'POST', '/api/executions', { case_id: kase, exec_number: '4' }))).id;
    const sp = (await j(await api(o.token, 'POST', '/api/service-papers', { case_id: kase, recipient: 'الخصم' }))).id;
    expect([poa, ex, sp].every(Boolean)).toBe(true);
    // المكتب التاني ما يقدرش يربط ورق بقضيته أو موكله
    expect((await api(o.token, 'POST', '/api/executions', { case_id: ocase, exec_number: '1' })).status).toBe(400);
    expect((await api(o.token, 'POST', '/api/poas', { client_id: oc, poa_number: '1' })).status).toBe(400);

    // حذف القضية: الحكم والتنفيذ والإعلانات والرول بيختفوا من الشاشات
    expect((await api(o.token, 'DELETE', `/api/cases/${kase}`)).status).toBe(200);
    expect((await j(await api(o.token, 'GET', '/api/judgments'))).judgments.length).toBe(0);
    expect((await j(await api(o.token, 'GET', '/api/executions'))).items.length).toBe(0);
    expect((await j(await api(o.token, 'GET', '/api/service-papers'))).items.length).toBe(0);
    expect((await j(await api(o.token, 'GET', '/api/sessions/roll?date=2027-02-01'))).sessions.length).toBe(0);
    expect((await j(await api(o.token, 'GET', '/api/cases?smart=appeal'))).length).toBe(0);
    // حذف الموكل: توكيلاته بتختفي
    expect((await api(o.token, 'DELETE', `/api/clients/${client}`)).status).toBe(200);
    expect((await j(await api(o.token, 'GET', '/api/poas'))).items.length).toBe(0);
  }, 60000);
});

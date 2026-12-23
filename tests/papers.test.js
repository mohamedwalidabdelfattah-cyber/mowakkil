// tests/papers.test.js — التوكيلات وملفات التنفيذ وأوراق المحضرين
import { describe, it, expect, beforeEach } from 'vitest';
import { env, SELF } from './setup.js';
import { poaStatus, poaWarning, paperNeedsFollowup } from '../web/js/papers.js';
import { checkPoaExpiry } from '../worker/services/notification-jobs.js';
import { cairoDay } from '../worker/lib/ai-quota.js';

describe('منطق التوكيلات والأوراق', () => {
  const t = '2026-12-23';
  it('حالة التوكيل', () => {
    expect(poaStatus({}, t).id).toBe('valid');
    expect(poaStatus({ expiry_date: '2027-06-01' }, t).id).toBe('valid');
    expect(poaStatus({ expiry_date: '2027-01-10' }, t)).toEqual({ id: 'soon', left: 18 });
    expect(poaStatus({ expiry_date: '2026-12-22' }, t).id).toBe('expired');
    expect(poaStatus({ expiry_date: '2027-06-01', revoked_at: '2026-12-01' }, t).id).toBe('revoked');
  });
  it('تحذير القضية الجديدة بس لو كل التوكيلات المتسجلة منتهية', () => {
    expect(poaWarning([], t)).toBe(null); // موكل مالوش توكيلات متسجلة = مفيش تحذير
    expect(poaWarning([{ expiry_date: '2026-01-01' }, { expiry_date: '2027-06-01' }], t)).toBe(null);
    expect(poaWarning([{ expiry_date: '2026-01-01' }, { revoked_at: '2026-02-01' }], t, 'أحمد')).toContain('«أحمد»');
  });
  it('ورقة المحضرين محتاجة متابعة بعد 14 يوم أو لو رجعت', () => {
    expect(paperNeedsFollowup({ status: 'sent', sent_date: '2026-12-01' }, t)).toBe(true);
    expect(paperNeedsFollowup({ status: 'sent', sent_date: '2026-12-15' }, t)).toBe(false);
    expect(paperNeedsFollowup({ status: 'returned' }, t)).toBe(true);
    expect(paperNeedsFollowup({ status: 'served', sent_date: '2026-01-01' }, t)).toBe(false);
  });
});

const SETUP_KEY = 'test-setup-key';
async function makeOffice(email) {
  const r = await SELF.fetch('https://x/api/auth/setup', {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-setup-key': SETUP_KEY },
    body: JSON.stringify({ office_name: 'مكتب التوكيلات', email, password: 'password123' }),
  });
  const d = await r.json();
  await env.DB.prepare(`INSERT OR REPLACE INTO subscriptions (office_id, plan, status) VALUES (?, 'pro', 'active')`).bind(d.office_id).run();
  const login = await SELF.fetch('https://x/api/auth/login', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: 'password123' }),
  });
  return { office_id: d.office_id, token: (await login.json()).token };
}
const api = (token, method, path, body) => SELF.fetch('https://x' + path, {
  method, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token }, body: body ? JSON.stringify(body) : undefined,
});
const addDays = (d, n) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };

describe('التوكيلات والتنفيذ والأوراق في الـ API', () => {
  beforeEach(() => { env.SETUP_KEY = SETUP_KEY; env.JWT_SECRET = 'test-jwt-secret'; });

  it('توكيل: إضافة وتحذير القضية الجديدة وتنبيه قبل الانتهاء، ومكتب تاني ما يشوفهوش', async () => {
    const o = await makeOffice('poa@test.com');
    const client = (await (await api(o.token, 'POST', '/api/clients', { name: 'محمود سالم', phone: '01000000001' })).json()).id;
    // من غير توكيلات: القضية الجديدة من غير تحذير التوكيل
    let r = await (await api(o.token, 'POST', '/api/cases', { case_number: '10 لسنة 2026', client_id: client })).json();
    expect((r.warnings || []).some(w => w.includes('توكيلات'))).toBe(false);

    expect((await api(o.token, 'POST', '/api/poas', { client_id: client })).status).toBe(400); // من غير رقم ولا مكتب
    expect((await api(o.token, 'POST', '/api/poas', { client_id: client, poa_number: '1', poa_type: 'hack' })).status).toBe(400);
    const expired = await api(o.token, 'POST', '/api/poas', { client_id: client, poa_number: '55 أ', notary_office: 'توثيق المعادي', expiry_date: '2020-01-01' });
    expect(expired.status).toBe(201);
    r = await (await api(o.token, 'POST', '/api/cases', { case_number: '11 لسنة 2026', client_id: client })).json();
    expect(r.warnings.some(w => w.includes('توكيلات الموكل «محمود سالم»'))).toBe(true);

    const soonRes = await (await api(o.token, 'POST', '/api/poas', { client_id: client, poa_number: '77 ب', expiry_date: addDays(cairoDay(), 7) })).json();
    expect(soonRes).toEqual({ id: expect.any(Number) });
    const soon = soonRes.id;
    r = await (await api(o.token, 'POST', '/api/cases', { case_number: '12 لسنة 2026', client_id: client })).json();
    expect((r.warnings || []).some(w => w.includes('توكيلات'))).toBe(false);

    const list = await (await api(o.token, 'GET', `/api/poas?client_id=${client}`)).json();
    expect(list.items.map(p => p.id)[0]).toBe((await expired.clone().json()).id);
    expect(list.items[0].client_name).toBe('محمود سالم');

    expect(await checkPoaExpiry(env)).toBeGreaterThanOrEqual(1);
    const n = await env.DB.prepare(`SELECT title FROM notifications WHERE type = 'poa_expiry' AND reference_id = ?`).bind(soon).first();
    expect(n.title).toContain('محمود سالم');
    expect(await checkPoaExpiry(env)).toBe(0); // مرة واحدة في اليوم

    // مكتب تاني: توكيله ما يظهرش ولا يتعدّل، وما ينفعش نسجّل توكيل لموكل عنده
    await env.DB.prepare(`INSERT INTO offices (id, name) VALUES (99003, 'مكتب تاني')`).run();
    const oc = (await env.DB.prepare(`INSERT INTO clients (office_id, name) VALUES (99003, 'غريب')`).run()).meta.last_row_id;
    const op = (await env.DB.prepare(`INSERT INTO poas (office_id, client_id, poa_number) VALUES (99003, ?, 'x')`).bind(oc).run()).meta.last_row_id;
    expect((await (await api(o.token, 'GET', '/api/poas')).json()).items.some(x => x.id === op)).toBe(false);
    expect((await api(o.token, 'PATCH', `/api/poas/${op}`, { revoked_at: '2026-12-01' })).status).toBe(404);
    expect((await api(o.token, 'POST', '/api/poas', { client_id: oc, poa_number: '9' })).status).toBe(400);
    expect((await SELF.fetch('https://x/api/poas')).status).toBe(401);

    expect((await api(o.token, 'PATCH', `/api/poas/${soon}`, { revoked_at: '2026-12-01' })).status).toBe(200);
    expect((await api(o.token, 'DELETE', `/api/poas/${soon}`)).status).toBe(200);
    expect((await (await api(o.token, 'GET', '/api/poas')).json()).items.length).toBe(1);
  }, 30000);

  it('ملف تنفيذ بمراحله وورقة محضرين لحد ما تتعلن', async () => {
    const o = await makeOffice('exec@test.com');
    const kase = (await (await api(o.token, 'POST', '/api/cases', { case_number: '20 لسنة 2026' })).json()).id;
    expect((await api(o.token, 'POST', '/api/executions', {})).status).toBe(400);
    const ex = (await (await api(o.token, 'POST', '/api/executions', { case_id: kase, exec_number: '3 تنفيذ', amount: 15000 })).json()).id;
    expect((await api(o.token, 'PATCH', `/api/executions/${ex}`, { stage: 'nope' })).status).toBe(400);
    expect((await api(o.token, 'PATCH', `/api/executions/${ex}`, { stage: 'seizure' })).status).toBe(200);
    let e = (await (await api(o.token, 'GET', `/api/executions?case_id=${kase}`)).json()).items[0];
    expect([e.stage, e.amount, e.case_number]).toEqual(['seizure', 15000, '20 لسنة 2026']);

    const p = (await (await api(o.token, 'POST', '/api/service-papers', { case_id: kase, recipient: 'الخصم', paper_type: 'petition' })).json()).id;
    let paper = (await (await api(o.token, 'GET', '/api/service-papers')).json()).items[0];
    expect([paper.status, !!paper.sent_date]).toEqual(['sent', true]);
    expect((await api(o.token, 'PATCH', `/api/service-papers/${p}`, { status: 'returned', return_reason: 'العنوان غلط' })).status).toBe(200);
    expect((await api(o.token, 'PATCH', `/api/service-papers/${p}`, { status: 'served' })).status).toBe(200);
    paper = (await (await api(o.token, 'GET', '/api/service-papers')).json()).items[0];
    expect([paper.status, !!paper.served_date, paper.return_reason]).toEqual(['served', true, 'العنوان غلط']);
  }, 30000);
});

// ربط التوكيلات بالقضايا والموكلين — إضافة بس: التوكيلات القديمة (من غير ربط ولا حقوق) بتشتغل زي ما هي.
import { SELF, env } from 'cloudflare:test';
import { describe, it, expect, beforeEach } from 'vitest';
import { casePoaCover, parseRights } from '../web/js/papers.js';

const T = '2026-12-24';
describe('casePoaCover (منطق صافي)', () => {
  it('موكل مالوش توكيلات = مفيش ملاحظات (المكاتب اللي مش بتسجل التوكيلات)', () => {
    expect(casePoaCover({ poas: [], today: T })).toEqual({ cover: null, how: null, notes: [] });
  });
  it('توكيل قديم «عام في القضايا» من غير ربط بيغطي كل قضايا الموكل', () => {
    const r = casePoaCover({ poas: [{ id: 1, poa_type: 'cases', expiry_date: null }], today: T });
    expect([r.cover.id, r.how, r.notes]).toEqual([1, 'auto', []]);
  });
  it('الخاص ما بيغطيش غير اللي اتربط بيه، والمربوط له الأولوية', () => {
    const poas = [{ id: 1, poa_type: 'special' }, { id: 2, poa_type: 'cases' }];
    expect(casePoaCover({ poas: [poas[0]], today: T }).notes[0]).toContain('«خاص»');
    expect(casePoaCover({ poas, linkedIds: [1], today: T }).how).toBe('linked');
    expect(casePoaCover({ poas, linkedIds: [1], today: T }).cover.id).toBe(1);
  });
  it('كله منتهي، وبينتهي قبل الجلسة، وحق ناقص لو الحقوق متسجلة بس', () => {
    expect(casePoaCover({ poas: [{ id: 1, poa_type: 'cases', expiry_date: '2026-01-01' }], today: T }).notes[0]).toContain('منتهية');
    const n = casePoaCover({ poas: [{ id: 1, poa_type: 'cases', expiry_date: '2027-01-05' }], today: T, nextDate: '2027-02-01' }).notes;
    expect(n[0]).toContain('قبل الجلسة الجاية');
    expect(casePoaCover({ poas: [{ id: 1, poa_type: 'cases' }], today: T, needs: ['appeal'] }).notes).toEqual([]);
    const m = casePoaCover({ poas: [{ id: 1, poa_type: 'cases', rights: 'litigate' }], today: T, needs: ['litigate', 'appeal'] }).notes;
    expect(m).toEqual(['مش متسجل في التوكيل: الطعن']);
  });
  it('المربوط بينتهي قبل الجلسة وفيه عام ساري بعدها: العام يغطي مع تنبيه', () => {
    const r = casePoaCover({ poas: [{ id: 1, poa_type: 'special', expiry_date: '2026-12-26' }, { id: 2, poa_type: 'cases', expiry_date: '2027-06-01' }], linkedIds: [1], today: T, nextDate: '2027-01-02' });
    expect([r.cover.id, r.how]).toEqual([2, 'auto']);
    expect(r.notes[0]).toContain('وبيغطيها التوكيل العام');
  });
  it('parseRights بيشيل القيم الغريبة، وnull = مش متسجلة', () => {
    expect(parseRights(null)).toBe(null);
    expect(parseRights('appeal,hack,appeal')).toEqual(['appeal']);
  });
});

const SETUP_KEY = 'test-setup-key';
async function makeOffice(email) {
  const r = await SELF.fetch('https://x/api/auth/setup', {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-setup-key': SETUP_KEY },
    body: JSON.stringify({ office_name: 'مكتب ربط التوكيلات', email, password: 'password123' }),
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
const j = r => r.json();

describe('ربط التوكيلات في الـ API', () => {
  beforeEach(() => { env.SETUP_KEY = SETUP_KEY; env.JWT_SECRET = 'test-jwt-secret'; });

  it('ربط وفك وتجديد، وتوكيل قديم من غير ربط شغال، وموكل تاني مرفوض', async () => {
    const o = await makeOffice('poalink@test.com');
    const c1 = (await j(await api(o.token, 'POST', '/api/clients', { name: 'هدى', phone: '01000000011' }))).id;
    const c2 = (await j(await api(o.token, 'POST', '/api/clients', { name: 'كريم', phone: '01000000012' }))).id;
    const k1 = (await j(await api(o.token, 'POST', '/api/cases', { case_number: '1 لسنة 2026', client_id: c1 }))).id;
    const k2 = (await j(await api(o.token, 'POST', '/api/cases', { case_number: '2 لسنة 2026', client_id: c2 }))).id;

    // مفيش توكيلات: مفيش ملاحظات
    let r = await j(await api(o.token, 'GET', `/api/cases/${k1}/poas`));
    expect([r.items.length, r.cover, r.notes]).toEqual([0, null, []]);

    // توكيل قديم بالشكل القديم (من غير rights) بيغطي تلقائي
    const old = (await j(await api(o.token, 'POST', '/api/poas', { client_id: c1, poa_number: '10 أ' }))).id;
    r = await j(await api(o.token, 'GET', `/api/cases/${k1}/poas`));
    expect([r.cover.id, r.how]).toEqual([old, 'auto']);

    // خاص بحقوق، والربط بيخليه هو اللي بيغطي
    const sp = (await j(await api(o.token, 'POST', '/api/poas', { client_id: c1, poa_number: '11 ب', poa_type: 'special', rights: ['litigate', 'zzz'] }))).id;
    expect((await api(o.token, 'PATCH', `/api/poas/${sp}/link`, { case_id: k2 })).status).toBe(400); // موكل تاني
    expect((await api(o.token, 'PATCH', `/api/poas/${sp}/link`, { case_id: k1 })).status).toBe(200);
    expect((await api(o.token, 'PATCH', `/api/poas/${sp}/link`, { case_id: k1 })).status).toBe(200); // مرتين = مفيش تكرار
    r = await j(await api(o.token, 'GET', `/api/cases/${k1}/poas`));
    expect([r.cover.id, r.how, r.cover.rights]).toEqual([sp, 'linked', 'litigate']);
    expect(r.items.find(p => p.id === sp).linked).toBe(1);
    const list = await j(await api(o.token, 'GET', `/api/poas?client_id=${c1}`));
    expect(list.items.find(p => p.id === sp).case_count).toBe(1);

    // تجديد: نسخة جديدة بنفس الحقوق والقضايا
    const nw = (await j(await api(o.token, 'POST', `/api/poas/${sp}/renew`, { expiry_date: '2030-01-01' }))).id;
    const row = await env.DB.prepare('SELECT poa_type, rights, expiry_date, client_id FROM poas WHERE id = ?').bind(nw).first();
    expect(row).toEqual({ poa_type: 'special', rights: 'litigate', expiry_date: '2030-01-01', client_id: c1 });
    expect((await env.DB.prepare('SELECT COUNT(*) AS n FROM poa_cases WHERE poa_id = ?').bind(nw).first()).n).toBe(1);

    // قضايا من غير توكيل ساري: k1 مغطية (عام قديم)، ولو العام اتلغى والخاص اتفك تبقى مكشوفة
    expect((await j(await api(o.token, 'GET', '/api/poas/uncovered'))).items.length).toBe(0);
    expect((await api(o.token, 'PATCH', `/api/poas/${old}`, { revoked_at: '2026-01-01' })).status).toBe(200);
    // فك الربط
    expect((await api(o.token, 'PATCH', `/api/poas/${sp}/link`, { case_id: k1, linked: false })).status).toBe(200);
    expect((await env.DB.prepare('SELECT COUNT(*) AS n FROM poa_cases WHERE poa_id = ?').bind(sp).first()).n).toBe(0);
    await env.DB.prepare('DELETE FROM poa_cases WHERE poa_id = ?').bind(nw).run();
    const un = (await j(await api(o.token, 'GET', '/api/poas/uncovered'))).items;
    expect(un.map(x => x.id)).toEqual([k1]); // k2 موكله مالوش توكيلات = مش بتظهر

    // توكيل مكتب تاني: ما يتربطش ولا يتجدد من هنا
    await env.DB.prepare(`INSERT INTO offices (id, name) VALUES (99011, 'مكتب تاني')`).run();
    const oc = (await env.DB.prepare(`INSERT INTO clients (office_id, name) VALUES (99011, 'غريب')`).run()).meta.last_row_id;
    const op = (await env.DB.prepare(`INSERT INTO poas (office_id, client_id, poa_number) VALUES (99011, ?, 'x')`).bind(oc).run()).meta.last_row_id;
    expect((await api(o.token, 'PATCH', `/api/poas/${op}/link`, { case_id: k1 })).status).toBe(404);
    expect((await api(o.token, 'POST', `/api/poas/${op}/renew`, {})).status).toBe(404);
    const ok2 = (await env.DB.prepare(`INSERT INTO cases (office_id, client_id, case_number) VALUES (99011, ?, 'x')`).bind(oc).run()).meta.last_row_id;
    expect((await api(o.token, 'GET', `/api/cases/${ok2}/poas`)).status).toBe(404);
    expect((await SELF.fetch(`https://x/api/cases/${k1}/poas`)).status).toBe(401);
  }, 30000);
});

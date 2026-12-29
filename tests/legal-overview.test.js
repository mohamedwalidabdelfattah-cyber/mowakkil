// tests/legal-overview.test.js
// تقرير الإدارة القانونية (شركات بس) + تقدير خطر القضية والمخصص.
import { describe, it, expect, beforeEach } from 'vitest';
import { env, SELF } from './setup.js';
import { clearAccessCache } from '../worker/lib/permissions.js';

let n = 1700;
async function call(method, path, body, token, headers = {}) {
  const h = { 'content-type': 'application/json', ...headers };
  if (token) h.authorization = 'Bearer ' + token;
  const r = await SELF.fetch('https://x' + path, { method, headers: h, body: body ? JSON.stringify(body) : undefined });
  let data = null; try { data = await r.json(); } catch {}
  return { status: r.status, data: data?.data ?? data, error: data?.error };
}
const signup = (extra = {}) => (++n, call('POST', '/api/signup', {
  office_name: 'حساب ' + n, full_name: 'مدير ' + n, phone: '012' + String(53000000 + n * 7717), password: 'password123', country: 'EG', ...extra,
}, null, { 'cf-connecting-ip': '10.11.' + (n % 250) + '.1' }));
async function member(owner, role = 'lawyer', extra = {}) {
  ++n;
  const phone = '015' + String(63000000 + n * 6113);
  const r = await call('POST', '/api/team', { full_name: 'عضو ' + n, phone, password: 'password123', role, ...extra }, owner.token);
  if (r.status !== 201) return { status: r.status, error: r.error };
  clearAccessCache();
  const l = await call('POST', '/api/auth/login', { email: phone, password: 'password123' });
  return { id: r.data.id, token: l.data.token };
}
beforeEach(() => { env.JWT_SECRET = 'test-jwt-secret'; clearAccessCache(); });

describe('تقرير الإدارة القانونية', () => {
  it('المكتب: 404، وتعديل القضية زي ما هو', async () => {
    const f = await signup();
    expect((await call('GET', '/api/legal-overview', null, f.data.token)).status).toBe(404);
    const c = await call('POST', '/api/cases', { case_number: '1/2027', court: 'x' }, f.data.token);
    expect(c.status).toBe(201);
    expect((await call('PATCH', `/api/cases/${c.data.id}`, { court: 'y' }, f.data.token)).status).toBe(200);
  });

  it('المخاطر والمخصصات، المحامين الخارجيين، العقود، الطلبات، توزيع الشغل، والصلاحيات', async () => {
    const s = await signup({ org_type: 'company', org_size: 'team', sector: 'industry' });
    expect(s.status).toBe(201);
    const t = s.data.token, office = s.data.office_id;
    await env.DB.prepare(`UPDATE offices SET plan = 'pro' WHERE id = ?`).bind(office).run().catch(() => {});
    clearAccessCache();

    const law = await member({ token: t }, 'lawyer');
    const sec = await member({ token: t }, 'secretary');
    const emp = await member({ token: t }, 'requester', { department: 'المبيعات' });
    expect(law.token && sec.token && emp.token).toBeTruthy();

    const oc = (await call('POST', '/api/outside-counsel', { name: 'مكتب الشريف' }, t)).data.id;
    const mk = async (b) => (await call('POST', '/api/cases', { court: 'محكمة', ...b }, t)).data.id;
    const c1 = await mk({ case_number: 'A1', client_role: 'مدعى عليه', claim_amount: 1000000, outside_counsel_id: oc, outside_budget: 50000 });
    const c2 = await mk({ case_number: 'A2', client_role: 'مدعي', claim_amount: 300000 });
    const c3 = await mk({ case_number: 'A3', client_role: 'متهم', claim_amount: 200000, confidential: 1 });

    // تقدير الخطر
    expect((await call('PATCH', `/api/cases/${c1}`, { risk_level: 'extreme' }, t)).status).toBe(400);
    expect((await call('PATCH', `/api/cases/${c1}`, { provision: -5 }, t)).status).toBe(400);
    expect((await call('PATCH', `/api/cases/${c1}`, { risk_level: 'high', provision: 600000 }, t)).status).toBe(200);
    expect((await call('PATCH', `/api/cases/${c2}`, { risk_level: 'low' }, t)).status).toBe(200);
    expect((await call('PATCH', `/api/cases/${c3}`, { risk_level: 'medium', provision: 50000 }, t)).status).toBe(200);
    const prof = (await call('GET', `/api/cases/${c1}/profile`, null, t)).data.case;
    expect(prof.risk_level).toBe('high');
    expect(prof.provision).toBe(600000);
    // تعديل عادي مع الحقول مبيمسحهاش
    expect((await call('PATCH', `/api/cases/${c1}`, { court: 'محكمة الاستئناف', risk_level: 'high', provision: 600000 }, t)).status).toBe(200);

    // مصروف على قضية المحامي الخارجي
    await env.DB.prepare(`INSERT INTO expenses (office_id, expense_date, description, amount, total_amount, case_id) VALUES (?,?,?,?,?,?)`)
      .bind(office, '2027-01-05', 'أتعاب مكتب خارجي', 20000, 20000, c1).run();
    // فريق القضية
    await env.DB.prepare(`INSERT OR IGNORE INTO case_members (office_id, case_id, user_id) VALUES (?,?,?)`).bind(office, c2, law.id).run();

    // عقد بينتهي قريب
    const today = (await call('GET', '/api/legal-overview', null, t)).data.today;
    const end = new Date(Date.parse(today + 'T00:00:00Z') + 40 * 864e5).toISOString().slice(0, 10);
    const k = await call('POST', '/api/contracts', { title: 'توريد خامات', counterparty: 'النور', value: 250000, start_date: '2026-01-01', end_date: end, status: 'active', owner_user_id: law.id }, t);
    expect(k.status).toBe(201);

    // طلبات
    const r1 = await call('POST', '/api/legal-requests', { title: 'مراجعة عقد', request_type: 'contract_review', priority: 'normal' }, emp.token);
    expect(r1.status).toBe(201);
    await call('POST', '/api/legal-requests', { title: 'استشارة', request_type: 'opinion', priority: 'urgent', assigned_to: law.id }, t);

    const o = await call('GET', '/api/legal-overview', null, t);
    expect(o.status).toBe(200);
    const d = o.data;
    expect(d.risk.total.n).toBe(3);
    expect(d.risk.against.high).toEqual({ n: 1, claim: 1000000, provision: 600000 });
    expect(d.risk.against.medium.n).toBe(1);
    expect(d.risk.by.low.claim).toBe(300000);
    expect(d.risk.total.provision).toBe(650000);
    expect(d.top_risk.map(x => x.case_number)).toEqual(['A1', 'A3']);
    expect(d.outside[0]).toMatchObject({ name: 'مكتب الشريف', open_cases: 1, budget: 50000, spent: 20000, used_pct: 40 });
    expect(d.contracts).toMatchObject({ active: 1, active_value: 250000, expiring_90: 1 });
    expect(d.contracts.expiring[0].title).toBe('توريد خامات');
    expect(d.requests).toMatchObject({ total: 2, open: 2, unassigned: 1 });
    const lw = d.workload.find(u => u.id === law.id);
    expect(lw).toMatchObject({ cases: 1, contracts: 1, requests: 1 });
    expect(d.workload.some(u => u.id === emp.id)).toBe(false);

    // الصلاحيات: السكرتير والمحامي ممنوعين، والموظف ممنوع
    expect((await call('GET', '/api/legal-overview', null, sec.token)).status).toBe(403);
    expect((await call('GET', '/api/legal-overview', null, law.token)).status).toBe(403);
    expect((await call('GET', '/api/legal-overview', null, emp.token)).status).toBe(403);

    // الشريك: يشوف التقرير من غير القضية السرية
    const partner = await member({ token: t }, 'partner');
    if (partner.token) {
      const p = await call('GET', '/api/legal-overview', null, partner.token);
      expect(p.status).toBe(200);
      expect(p.data.risk.total.n).toBe(2);
      expect(p.data.top_risk.map(x => x.case_number)).toEqual(['A1']);
    }
  });
});

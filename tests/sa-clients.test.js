// tests/sa-clients.test.js — «كل العملاء» وكارت العميل: الدمج ونطاق الرؤية
import { describe, it, expect } from 'vitest';
import { SELF } from 'cloudflare:test';
import { env } from './setup.js';
import { signJWT } from '../worker/lib/jwt.js';
import { routes } from '../worker/routes/sa-clients.js';
import { saPermFor, saCan, SA_PRESETS, forgetSuperAdmin } from '../worker/lib/sa-permissions.js';

let n = 0;
const uniq = () => `${Date.now()}${++n}`;
const mkAdmin = async (name, role = 'staff', perms = []) => {
  const r = await env.DB.prepare(`INSERT INTO super_admins (email, password_hash, salt, full_name, role) VALUES (?, 'x', 'y', ?, ?)`)
    .bind(`cl${uniq()}@t.com`, name, role).run();
  return { admin_id: r.meta.last_row_id, isOwner: role === 'owner', perms };
};
const call = async (sa, path) => {
  const route = routes.find(r => (r.path instanceof RegExp ? r.path.test(path) : r.path === path));
  const m = route.path instanceof RegExp ? path.match(route.path) : [];
  const res = await route.handler({ env, params: m.slice(1), superAdmin: sa, url: new URL('https://x' + path), request: new Request('https://x' + path) });
  const j = await res.json();
  return { status: res.status, data: j.data ?? j };
};

describe('all clients', () => {
  it('any team member may read; scope is decided inside', () => {
    const tele = { isOwner: false, perms: [] };
    for (const p of ['/api/superadmin/clients', '/api/superadmin/clients/office/3', '/api/superadmin/clients/lead/3']) expect(saCan(tele, saPermFor('GET', p))).toBe(true);
  });

  it('merges offices and leads with who contacted, and limits staff to their own', async () => {
    const owner = await mkAdmin('المالك', 'owner');
    const sara = await mkAdmin('سارة'), ali = await mkAdmin('علي');
    const office = (await env.DB.prepare(`INSERT INTO offices (name, status, trial_ends_at) VALUES ('مكتب سارة', 'trial', datetime('now','+10 days'))`).run()).meta.last_row_id;
    await env.DB.prepare(`INSERT INTO users (office_id, email, password_hash, salt, role, full_name, phone) VALUES (?,?,'x','y','admin','صاحب','01012345678')`).bind(office, `u${uniq()}@t.com`).run();
    await env.DB.prepare(`INSERT INTO office_followup (office_id, assigned_to) VALUES (?, ?)`).bind(office, sara.admin_id).run();
    await env.DB.prepare(`INSERT INTO sa_contacts (office_id, agent_id, channel, outcome, note, created_at) VALUES (?,?,'call','interested','عايز عرض','2026-01-01 10:00:00'), (?,?,'call','no_answer',NULL,'2026-01-02 10:00:00')`).bind(office, sara.admin_id, office, sara.admin_id).run();
    await env.DB.prepare(`INSERT INTO sa_tasks (office_id, assigned_to, kind, due_at) VALUES (?,?,'call','2026-02-01')`).bind(office, sara.admin_id).run();
    const lead = (await env.DB.prepare(`INSERT INTO sa_leads (name, phone, assigned_to) VALUES ('محتمل علي', '01099999999', ?)`).bind(ali.admin_id).run()).meta.last_row_id;

    const all = (await call(owner, '/api/superadmin/clients')).data.rows;
    const o = all.find(r => r.kind === 'office' && r.id === office);
    expect(o).toMatchObject({ contacted: true, contacts_count: 2, last_outcome: 'no_answer', verdict: 'yes', last_contact_by: 'سارة', next_followup_at: '2026-02-01', stage: 'trial' });
    expect(all.find(r => r.kind === 'lead' && r.id === lead)).toMatchObject({ contacted: false, stage: 'lead' });

    const s = (await call(sara, '/api/superadmin/clients')).data.rows;
    expect(s.some(r => r.kind === 'office' && r.id === office)).toBe(true);
    expect(s.some(r => r.kind === 'lead' && r.id === lead)).toBe(false);
    const a = (await call(ali, '/api/superadmin/clients')).data.rows;
    expect(a.map(r => `${r.kind}:${r.id}`)).toEqual([`lead:${lead}`]);

    const card = await call(sara, `/api/superadmin/clients/office/${office}`);
    expect(card.status).toBe(200);
    expect(card.data.office.assigned_name).toBe('سارة');
    expect(card.data.contacts).toHaveLength(2);
    expect(card.data.tasks).toHaveLength(1);
    expect((await call(ali, `/api/superadmin/clients/office/${office}`)).status).toBe(404);
    expect((await call(sara, `/api/superadmin/clients/lead/${lead}`)).status).toBe(404);
    expect((await call(ali, `/api/superadmin/clients/lead/${lead}`)).data.lead.name).toBe('محتمل علي');
  });
});

// الأدوار الجاهزة على الـ worker الحقيقي (التوجيه + الصلاحيات) وبعدها التوزيع من أوله لآخره
describe('permissions and distribution end to end', () => {
  const api = async (sa, method, path, body) => {
    const token = await signJWT({ super: true, admin_id: sa.admin_id }, env.JWT_SECRET);
    const res = await SELF.fetch('https://x' + path, { method, headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, data: await res.json() };
  };
  const mkRole = async (name, preset) => {
    const sa = await mkAdmin(name, preset === 'owner' ? 'owner' : 'staff');
    await env.DB.prepare('UPDATE super_admins SET permissions = ? WHERE id = ?').bind(JSON.stringify(SA_PRESETS[preset] || []), sa.admin_id).run();
    return sa;
  };
  const mkOffice = async (phone) => {
    const id = (await env.DB.prepare(`INSERT INTO offices (name, status, trial_ends_at) VALUES ('م', 'trial', datetime('now','+10 days'))`).run()).meta.last_row_id;
    await env.DB.prepare(`INSERT INTO users (office_id, email, password_hash, salt, role, full_name, phone) VALUES (?,?,'x','y','admin','ص',?)`).bind(id, `r${uniq()}@t.com`, phone).run();
    await env.DB.prepare(`INSERT INTO subscriptions (office_id, plan, status, amount_paid) VALUES (?, 'pro', 'trial', 500)`).bind(id).run();
    return id;
  };

  it('each role sees and does only what it may, and assignment moves everything', async () => {
    const owner = await mkRole('مالك', 'owner');
    const sup = await mkRole('مشرف', 'supervisor'), tele = await mkRole('تلي', 'telesales'), tele2 = await mkRole('تلي٢', 'telesales'), sales = await mkRole('سيلز', 'sales');
    const a = await mkOffice('01011111111'), b = await mkOffice('01022222222');
    const mine = async (sa) => (await api(sa, 'GET', '/api/superadmin/clients')).data.rows.filter((r) => r.kind === 'office' && [a, b].includes(r.id)).map((r) => r.id).sort((x, y) => x - y);
    const card = (sa, id) => api(sa, 'GET', `/api/superadmin/clients/office/${id}`);

    // قبل التوزيع
    expect(await mine(tele)).toEqual([]);
    expect(await mine(sales)).toEqual([a, b]);
    // مين يقدر يوزّع
    for (const sa of [tele, sales]) expect((await api(sa, 'POST', '/api/superadmin/work/assign', { office_ids: [a], agent_ids: [sa.admin_id] })).status).toBe(403);
    expect((await api(sup, 'POST', '/api/superadmin/work/assign', { office_ids: [a], agent_ids: [tele.admin_id] })).status).toBe(200);

    expect(await mine(tele)).toEqual([a]);
    expect((await card(tele, b)).status).toBe(404);
    const c1 = (await card(tele, a)).data;
    expect(c1.users[0].phone).toBe('01011111111');
    expect(c1.office.amount_paid).toBeUndefined();
    expect((await card(owner, a)).data.office.amount_paid).toBe(500);
    expect((await card(sales, a)).data.office.assigned_name).toBe('تلي');

    // موظف يشوف الكل يسجّل على عميل زميله من غير ما ياخد مهمته
    expect((await api(sales, 'POST', '/api/superadmin/work/contacts', { office_id: a, outcome: 'answered' })).status).toBe(200);
    expect((await api(tele, 'POST', '/api/superadmin/work/contacts', { office_id: b, outcome: 'answered' })).status).toBe(404);

    // نقل لموظف تاني: العميل ومهامه المفتوحة بتروح معاه
    await api(sup, 'POST', '/api/superadmin/work/assign', { office_ids: [a], agent_ids: [tele2.admin_id] });
    expect(await mine(tele)).toEqual([]);
    expect((await card(tele, a)).status).toBe(404);
    const c2 = (await card(tele2, a)).data;
    expect(c2.tasks.filter((t) => t.status === 'open').every((t) => t.assigned_to === tele2.admin_id)).toBe(true);
    expect((await api(tele2, 'POST', '/api/superadmin/work/contacts', { office_id: a, outcome: 'interested', task_id: c2.tasks.find((t) => t.status === 'open').id })).status).toBe(200);

    // شيل التوزيع
    await api(sup, 'POST', '/api/superadmin/work/assign', { office_ids: [a], unassign: true });
    expect(await mine(tele2)).toEqual([]);

    // المحتملين
    const lead = (await env.DB.prepare(`INSERT INTO sa_leads (name, phone) VALUES ('ل', '01033333333')`).run()).meta.last_row_id;
    const leads = async (sa) => (await api(sa, 'GET', '/api/superadmin/clients')).data.rows.some((r) => r.kind === 'lead' && r.id === lead);
    expect([await leads(sup), await leads(tele), await leads(sales)]).toEqual([true, false, false]);
    expect((await api(tele, 'POST', '/api/superadmin/leads/assign', { lead_ids: [lead], agent_ids: [tele.admin_id] })).status).toBe(403);
    expect((await api(sup, 'POST', '/api/superadmin/leads/assign', { lead_ids: [lead], agent_ids: [tele.admin_id] })).status).toBe(200);
    expect([await leads(tele), await leads(tele2)]).toEqual([true, false]);
    expect((await api(tele2, 'POST', `/api/superadmin/leads/${lead}/activity`, { outcome: 'answered' })).status).toBe(403);
    expect((await api(tele, 'POST', `/api/superadmin/leads/${lead}/activity`, { outcome: 'answered' })).status).toBe(200);
  });
});

describe('sales control', () => {
  it('owner sets target and script, monitors see the team, staff only themselves', async () => {
    const owner = await mkAdmin('مالك', 'owner'), tele = await mkAdmin('تلي');
    forgetSuperAdmin(owner.admin_id); forgetSuperAdmin(tele.admin_id); // أرقام الحسابات بتتكرر بين الاختبارات
    const api = async (sa, method, path, body) => {
      const token = await signJWT({ super: true, admin_id: sa.admin_id }, env.JWT_SECRET);
      const res = await SELF.fetch('https://x' + path, { method, headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
      return { status: res.status, data: await res.json() };
    };
    expect((await api(tele, 'PUT', '/api/superadmin/sales/settings', { daily_target: 5 })).status).toBe(403);
    expect((await api(owner, 'PUT', '/api/superadmin/sales/settings', { daily_target: 30, script: 'أهلاً {name}' })).status).toBe(200);
    const lead = (await env.DB.prepare(`INSERT INTO sa_leads (name, phone, assigned_to) VALUES ('ه', '01044444444', ?)`).bind(tele.admin_id).run()).meta.last_row_id;
    await api(tele, 'POST', `/api/superadmin/leads/${lead}/activity`, { outcome: 'interested' });
    const mine = (await api(tele, 'GET', '/api/superadmin/sales')).data;
    expect(mine).toMatchObject({ daily_target: 30, script: 'أهلاً {name}', can_edit: false, me: { contacts: 1, reached: 1, interested: 1 } });
    expect(mine.team).toBeUndefined();
    const all = (await api(owner, 'GET', '/api/superadmin/sales')).data;
    expect(all.team.find((a) => a.id === tele.admin_id)).toMatchObject({ contacts: 1, leads: 1 });
  });
});

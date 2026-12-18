// tests/sa-leads.test.js — استيراد العملاء المحتملين من Excel وتوزيعهم ومتابعتهم
import { describe, it, expect } from 'vitest';
import { env } from './setup.js';
import { routes, cleanRow, smartPhone } from '../worker/routes/sa-leads.js';
import { saPermFor, saCan } from '../worker/lib/sa-permissions.js';

let n = 0;
const mkAdmin = async (name, role = 'staff', perms = []) => {
  const r = await env.DB.prepare(`INSERT INTO super_admins (email, password_hash, salt, full_name, role) VALUES (?, 'x', 'y', ?, ?)`)
    .bind(`lead${Date.now()}${++n}@t.com`, name, role).run();
  return { admin_id: r.meta.last_row_id, isOwner: role === 'owner', perms };
};
const call = async (sa, method, path, body) => {
  const clean = path.split('?')[0];
  const route = routes.find(r => r.method === method && (r.path instanceof RegExp ? r.path.test(clean) : r.path === clean));
  if (!route) throw new Error('no route ' + method + ' ' + path);
  const m = route.path instanceof RegExp ? clean.match(route.path) : [];
  const res = await route.handler({ env, params: m.slice(1), superAdmin: sa, url: new URL('https://x' + path), request: new Request('https://x' + path, { method, body: body ? JSON.stringify(body) : undefined }) });
  return { status: res.status, json: await res.json() };
};
const uniq = () => `${Date.now()}${++n}`;
const phone = () => '010' + String(Math.floor(Math.random() * 1e8)).padStart(8, '0');

describe('lead import', () => {
  it('permissions: import/assign need work.assign, viewing is for any team member', () => {
    const tele = { isOwner: false, perms: ['followup.send'] };
    expect(saCan(tele, saPermFor('POST', '/api/superadmin/leads/import'))).toBe(false);
    expect(saCan(tele, saPermFor('POST', '/api/superadmin/leads/assign'))).toBe(false);
    expect(saCan(tele, saPermFor('POST', '/api/superadmin/leads/batches/3/undo'))).toBe(false);
    expect(saCan(tele, saPermFor('GET', '/api/superadmin/leads'))).toBe(true);
    expect(saCan(tele, saPermFor('POST', '/api/superadmin/leads/5/activity'))).toBe(true);
    expect(saCan({ isOwner: false, perms: ['work.assign'] }, saPermFor('POST', '/api/superadmin/leads/import'))).toBe(true);
  });

  it('cleans rows: arabic digits, country, bad phones', () => {
    expect(cleanRow({ phone: '٠١٠١٢٣٤٥٦٧٨' }).phone).toBe('01012345678');
    expect(cleanRow({ phone: '0501234567', country: 'السعودية' })).toMatchObject({ phone: '+966501234567', country: 'SA' });
    expect(cleanRow({ phone: '+966 50 123 4567' })).toMatchObject({ phone: '+966501234567', country: 'SA' });
    expect(cleanRow({ phone: '123' }).bad).toBeTruthy();
    expect(cleanRow({ name: 'x' }).bad).toBeTruthy();
    expect(cleanRow({ email: 'A@B.com' }).email).toBe('a@b.com');
    expect(cleanRow({ email: 'bad' }).bad).toBeTruthy();
  });

  it('preview classifies without writing; import distributes evenly and blocks duplicates', async () => {
    const owner = await mkAdmin('المالك', 'owner');
    const a = await mkAdmin('سارة'), b = await mkAdmin('كريم');
    const p1 = phone(), p2 = phone(), p3 = phone(), p4 = phone(), customer = phone();
    await env.DB.prepare(`INSERT INTO offices (id, name, status) VALUES (?, 'عميل حالي', 'trial')`).bind(70000 + Math.floor(Math.random() * 9e4)).run();
    const oid = (await env.DB.prepare(`SELECT id FROM offices ORDER BY id DESC LIMIT 1`).first()).id;
    await env.DB.prepare(`INSERT INTO users (office_id, email, password_hash, salt, role, full_name, phone) VALUES (?,?,?,?,'admin','س',?)`).bind(oid, `c${uniq()}@t.com`, 'x', 'y', customer).run();
    const rows = [
      { name: 'أ', phone: p1 }, { name: 'ب', phone: p2 }, { name: 'ج', phone: p3 }, { name: 'د', phone: p4 },
      { name: 'مكرر في الملف', phone: p1 }, { name: 'من غير رقم' }, { name: 'عميل حالي', phone: customer },
    ];
    const before = (await env.DB.prepare('SELECT COUNT(*) c FROM sa_leads').first()).c;
    const pv = (await call(owner, 'POST', '/api/superadmin/leads/import', { rows, preview: true })).json;
    expect(pv).toMatchObject({ preview: true, total: 7, ok: 4, invalid: 1, duplicate_file: 1, already_customer: 1, duplicate_lead: 0 });
    expect((await env.DB.prepare('SELECT COUNT(*) c FROM sa_leads').first()).c).toBe(before);
    const r = (await call(owner, 'POST', '/api/superadmin/leads/import', { rows, filename: 'x.xlsx', agent_ids: [a.admin_id, b.admin_id] })).json;
    expect(r.imported).toBe(4);
    expect(r.per[a.admin_id]).toBe(2); expect(r.per[b.admin_id]).toBe(2);
    const again = (await call(owner, 'POST', '/api/superadmin/leads/import', { rows, preview: true })).json;
    expect(again.duplicate_lead).toBe(5); expect(again.ok).toBe(0); // 4 + المكرر جوه الملف (نفس رقم أ)
    expect((await call(owner, 'POST', '/api/superadmin/leads/import', { rows })).status).toBe(400); // مفيش صالح
    expect((await call(owner, 'POST', '/api/superadmin/leads/import', { rows: [] })).status).toBe(400);
    expect((await call(owner, 'POST', '/api/superadmin/leads/import', { rows: [{ phone: phone() }], agent_ids: [999999] })).status).toBe(400);
    // الموظف بيشوف بتوعه بس
    const mine = (await call(a, 'GET', '/api/superadmin/leads')).json;
    expect(mine.rows.length).toBe(2); expect(mine.can_manage).toBe(false);
    expect(mine.rows.every(x => x.assigned_to === a.admin_id)).toBe(true);
    expect((await call(owner, 'GET', `/api/superadmin/leads?batch=${r.batch_id}`)).json.total).toBe(4);
  });

  it('activity updates status, blocks other agents, only managers reassign; undo keeps worked leads', async () => {
    const owner = await mkAdmin('المالك', 'owner');
    const a = await mkAdmin('سارة'), b = await mkAdmin('كريم');
    const r = (await call(owner, 'POST', '/api/superadmin/leads/import', { rows: [{ name: 'ل1', phone: phone() }, { name: 'ل2', phone: phone() }], agent_ids: [a.admin_id] })).json;
    const leads = (await call(a, 'GET', `/api/superadmin/leads?batch=${r.batch_id}`)).json.rows;
    const [l1, l2] = leads;
    expect((await call(b, 'POST', `/api/superadmin/leads/${l1.id}/activity`, { outcome: 'interested' })).status).toBe(403);
    expect((await call(a, 'POST', `/api/superadmin/leads/${l1.id}/activity`, { outcome: 'nope' })).status).toBe(400);
    const done = (await call(a, 'POST', `/api/superadmin/leads/${l1.id}/activity`, { outcome: 'interested', note: 'عايز عرض', next_followup_at: '2026-12-25' })).json;
    expect(done.status).toBe('interested');
    const after = (await call(a, 'GET', `/api/superadmin/leads?batch=${r.batch_id}&status=interested`)).json.rows[0];
    expect(after).toMatchObject({ id: l1.id, contacts_count: 1, next_followup_at: '2026-12-25', last_outcome: 'interested' });
    expect((await call(a, 'GET', `/api/superadmin/leads/${l1.id}/activities`)).json.activities[0].note).toBe('عايز عرض');
    await call(a, 'POST', `/api/superadmin/leads/${l1.id}/activity`, { outcome: 'subscribed' });
    expect((await call(a, 'GET', `/api/superadmin/leads/${l1.id}/activities`)).json.activities.length).toBe(2);
    expect((await call(a, 'PATCH', `/api/superadmin/leads/${l2.id}`, { assigned_to: b.admin_id })).status).toBe(403);
    expect((await call(owner, 'PATCH', `/api/superadmin/leads/${l2.id}`, { assigned_to: b.admin_id })).status).toBe(200);
    expect((await call(b, 'GET', '/api/superadmin/leads')).json.rows.some(x => x.id === l2.id)).toBe(true);
    const un = (await call(owner, 'POST', `/api/superadmin/leads/batches/${r.batch_id}/undo`)).json;
    expect(un).toEqual({ removed: 1, kept: 1 }); // ل2 اتشال، ل1 اتشتغل عليه فيفضل
    const re = (await call(owner, 'POST', '/api/superadmin/leads/assign', { lead_ids: [l1.id], agent_ids: [b.admin_id] })).json;
    expect(re.assigned).toBe(1);
    expect((await call(owner, 'POST', '/api/superadmin/leads/assign', { lead_ids: [l1.id], agent_ids: [] })).status).toBe(400);
  });

  it('smartPhone fixes missing zero, intl formats, excel numbers, multiple numbers', () => {
    const p = (x, c) => smartPhone(x, c).phone;
    expect(p('1012345678')).toBe('01012345678');          // ناقص الصفر
    expect(p('201012345678')).toBe('01012345678');
    expect(p('+20 10 1234 5678')).toBe('01012345678');
    expect(p('+20 (0)10 1234 5678')).toBe('01012345678');
    expect(p('0020 101 234 5678')).toBe('01012345678');
    expect(p('1.012345678E+9')).toBe('01012345678');      // Excel
    expect(p('01012345678 / 01123456789')).toBe('01012345678');
    expect(p('01012345678.0')).toBe('01012345678');
    expect(p('0501234567')).toBe('+966501234567');
    expect(p('501234567')).toBe('+966501234567');
    expect(p('966501234567')).toBe('+966501234567');
    expect(p('00966 50 123 4567')).toBe('+966501234567');
    expect(p('+9660501234567')).toBe('+966501234567');
    expect(p('0225551234')).toBe('0225551234');           // أرضي
    expect(p('+971501234567')).toBe('+971501234567');     // دولي تاني
    expect(p('12345')).toBeNull();
    expect(p('abc')).toBeNull();
  });

  it('custom allocations (100/200 style), over-allocation rejected, delete leads and batch', async () => {
    const owner = await mkAdmin('المالك', 'owner');
    const a = await mkAdmin('سارة'), b = await mkAdmin('كريم');
    const rows = Array.from({ length: 10 }, (_, i) => ({ name: 'ع' + i, phone: phone() }));
    const bad = await call(owner, 'POST', '/api/superadmin/leads/import', { rows, allocations: [{ agent_id: a.admin_id, count: 8 }, { agent_id: b.admin_id, count: 5 }] });
    expect(bad.status).toBe(400);
    const r = (await call(owner, 'POST', '/api/superadmin/leads/import', { rows, allocations: [{ agent_id: a.admin_id, count: 6 }, { agent_id: b.admin_id, count: 3 }] })).json;
    expect(r.per[a.admin_id]).toBe(6); expect(r.per[b.admin_id]).toBe(3);
    const un = (await call(owner, 'GET', `/api/superadmin/leads?batch=${r.batch_id}&assigned=none`)).json;
    expect(un.total).toBe(1);                                   // الباقي من غير توزيع
    // إعادة توزيع بأعداد مختلفة
    const all = (await call(owner, 'GET', `/api/superadmin/leads?batch=${r.batch_id}&limit=100`)).json.rows.map(x => x.id);
    const re = (await call(owner, 'POST', '/api/superadmin/leads/assign', { lead_ids: all, allocations: [{ agent_id: b.admin_id, count: 7 }, { agent_id: a.admin_id, count: 2 }] })).json;
    expect(re.assigned).toBe(9);
    expect((await call(owner, 'GET', `/api/superadmin/leads?batch=${r.batch_id}&assigned=${b.admin_id}`)).json.total).toBe(7);
    // حذف
    expect(saCan({ isOwner: false, perms: [] }, saPermFor('POST', '/api/superadmin/leads/delete'))).toBe(false);
    expect(saCan({ isOwner: false, perms: [] }, saPermFor('POST', '/api/superadmin/leads/batches/4/delete'))).toBe(false);
    const d = (await call(owner, 'POST', '/api/superadmin/leads/delete', { lead_ids: all.slice(0, 3) })).json;
    expect(d.removed).toBe(3);
    await call(owner, 'POST', `/api/superadmin/leads/${all[5]}/activity`, { outcome: 'interested' });
    const db = (await call(owner, 'POST', `/api/superadmin/leads/batches/${r.batch_id}/delete`)).json;
    expect(db.removed).toBe(7);                                 // الباقي كله حتى اللي اتشتغل عليه
    expect((await call(owner, 'GET', `/api/superadmin/leads?batch=${r.batch_id}`)).json.total).toBe(0);
    expect((await call(owner, 'POST', `/api/superadmin/leads/batches/${r.batch_id}/delete`)).status).toBe(404);
  });
});

import { describe as d2, it as i2, expect as e2 } from 'vitest';
d2('preview shows fixed phones', () => {
  i2('reports fixed samples', async () => {
    const owner = { admin_id: 1, isOwner: true, perms: [] };
    const route = routes.find(r => r.path === '/api/superadmin/leads/import');
    const res = await route.handler({ env, params: [], superAdmin: owner, url: new URL('https://x'), request: new Request('https://x', { method: 'POST', body: JSON.stringify({ preview: true, rows: [{ phone: '1012345679' }, { phone: '01012345680' }, { phone: '501234599' }] }) }) });
    const j = await res.json();
    e2(j.fixed_count).toBe(2);
    e2(j.fixed.map(f => f.to)).toEqual(['01012345679', '+966501234599']);
  });
});

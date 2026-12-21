// tests/sa-password.test.js — «كلمة السر بتاعتي» في لوحة الإدارة + خروج الأجهزة التانية بعد تغيير كلمة السر
import { describe, it, expect } from 'vitest';
import { SELF } from 'cloudflare:test';
import { env } from './setup.js';
import { hashPassword } from '../worker/lib/crypto.js';
import { forgetSuperAdmin } from '../worker/lib/sa-permissions.js';

let n = 0;
const uniq = () => `${Date.now()}${++n}`;
const ORIGIN = 'http://localhost:8788';
async function mkAdmin(role, pass) {
  const email = `pw${uniq()}@t.com`;
  const { hash, salt } = await hashPassword(pass);
  const r = await env.DB.prepare(`INSERT INTO super_admins (email, password_hash, salt, full_name, role) VALUES (?, ?, ?, ?, ?)`)
    .bind(email, hash, salt, 'اختبار ' + role, role).run();
  return { id: r.meta.last_row_id, email };
}
const req = (path, { method = 'GET', token, body } = {}) => SELF.fetch('https://api.test' + path, {
  method, headers: { 'content-type': 'application/json', origin: ORIGIN, 'cf-connecting-ip': '10.9.' + (n % 250) + '.' + (++n % 250), ...(token ? { authorization: 'Bearer ' + token } : {}) },
  body: body ? JSON.stringify(body) : undefined,
});
const login = async (email, password) => { const r = await req('/api/superadmin/login', { method: 'POST', body: { email, password } }); const j = await r.json(); return { status: r.status, token: (j.data ?? j)?.token, error: j.error }; };
const change = (token, body) => req('/api/superadmin/me/password', { method: 'POST', token, body });

describe('super admin: change my own password', () => {
  it('owner changes own password: old token stops, new token works, old password fails', async () => {
    const a = await mkAdmin('owner', 'OldPass#2026');
    const s1 = await login(a.email, 'OldPass#2026'); expect(s1.status).toBe(200);
    const s2 = await login(a.email, 'OldPass#2026'); // جهاز تاني
    const r = await change(s1.token, { current_password: 'OldPass#2026', new_password: 'NewPass#2026' });
    expect(r.status).toBe(200);
    const rj = await r.json(); const fresh = (rj.data ?? rj).token; expect(fresh).toBeTruthy();
    forgetSuperAdmin(a.id);
    expect((await req('/api/superadmin/me', { token: s2.token })).status).toBe(401); // الجهاز التاني خرج
    expect((await req('/api/superadmin/me', { token: fresh })).status).toBe(200);    // الجهاز ده فضل داخل
    expect((await login(a.email, 'OldPass#2026')).status).toBe(401);
    const nl = await login(a.email, 'NewPass#2026'); expect(nl.error ?? nl.status).toBe(200);
    const log = await env.DB.prepare(`SELECT metadata FROM audit_log WHERE action = 'sa_password_change' AND entity_id = ? ORDER BY id DESC`).bind(a.id).first();
    expect(log).toBeTruthy(); expect(String(log.metadata)).not.toContain('NewPass');
  });

  it('staff can change only their own, and need the current password', async () => {
    const s = await mkAdmin('staff', 'StaffPass#1');
    const t = (await login(s.email, 'StaffPass#1')).token;
    expect((await change(t, { current_password: 'wrong-one', new_password: 'StaffPass#2' })).status).toBe(400);
    expect((await change(t, { current_password: 'StaffPass#1', new_password: 'short' })).status).toBe(400);
    expect((await change(t, { current_password: 'StaffPass#1', new_password: 'StaffPass#1' })).status).toBe(400);
    const ok = await change(t, { current_password: 'StaffPass#1', new_password: 'StaffPass#2' });
    expect(ok.status).toBe(200);
    // الطلب مفيهوش id: مفيش طريقة يغيّر بيها كلمة سر حد تاني
    const other = await mkAdmin('owner', 'OwnerPass#1');
    expect((await login(other.email, 'OwnerPass#1')).status).toBe(200);
  });

  it('no token → rejected', async () => {
    expect((await change(null, { current_password: 'a', new_password: 'bbbbbbbb' })).status).toBe(403);
  });

  it('owner resetting a staff password logs that staff member out', async () => {
    const o = await mkAdmin('owner', 'OwnerPass#9'); const s = await mkAdmin('staff', 'StaffPass#9');
    const ot = (await login(o.email, 'OwnerPass#9')).token; const st = (await login(s.email, 'StaffPass#9')).token;
    expect((await req(`/api/superadmin/team/${s.id}`, { method: 'PATCH', token: ot, body: { password: 'StaffNew#99' } })).status).toBe(200);
    forgetSuperAdmin(s.id);
    expect((await req('/api/superadmin/me', { token: st })).status).toBe(401);
    expect((await login(s.email, 'StaffNew#99')).status).toBe(200);
  });
});

// tests/sa-chat.test.js — شات فريق الإدارة: غرفة الفريق، الخاص، المجموعات، الصلاحيات
import { describe, it, expect } from 'vitest';
import { env } from './setup.js';
import { routes } from '../worker/routes/sa-chat.js';
import { saPermFor, saCan } from '../worker/lib/sa-permissions.js';

let n = 0;
const mkAdmin = async (name, role = 'staff') => {
  const r = await env.DB.prepare(`INSERT INTO super_admins (email, password_hash, salt, full_name, role) VALUES (?, 'x', 'y', ?, ?)`)
    .bind(`chat${Date.now()}${++n}@t.com`, name, role).run();
  const id = r.meta.last_row_id;
  return { admin_id: id, isOwner: role === 'owner', perms: [] };
};
const call = async (sa, method, path, body) => {
  const route = routes.find(r => r.method === method && (r.path instanceof RegExp ? r.path.test(path.split('?')[0]) : r.path === path.split('?')[0]));
  if (!route) throw new Error('no route ' + method + ' ' + path);
  const m = route.path instanceof RegExp ? path.split('?')[0].match(route.path) : [];
  const res = await route.handler({
    env, params: m.slice(1), superAdmin: sa, url: new URL('https://x' + path),
    request: new Request('https://x' + path, { method, body: body ? JSON.stringify(body) : undefined }),
  });
  return { status: res.status, json: await res.json() };
};

describe('team chat', () => {
  it('every chat route is open to any team member', () => {
    const tele = { isOwner: false, perms: [] };
    for (const [m, p] of [['GET', '/api/superadmin/chat/rooms'], ['POST', '/api/superadmin/chat/rooms'], ['GET', '/api/superadmin/chat/unread'],
      ['GET', '/api/superadmin/chat/rooms/3/messages'], ['POST', '/api/superadmin/chat/rooms/3/messages'], ['DELETE', '/api/superadmin/chat/messages/9']]) {
      expect(saCan(tele, saPermFor(m, p)), `${m} ${p}`).toBe(true);
    }
  });

  it('team room: message reaches everyone, unread counts, reading clears it', async () => {
    const a = await mkAdmin('أحمد'), b = await mkAdmin('سارة');
    const ra = (await call(a, 'GET', '/api/superadmin/chat/rooms')).json;
    const rb = (await call(b, 'GET', '/api/superadmin/chat/rooms')).json;
    const team = ra.rooms.find(r => r.kind === 'team');
    expect(team.id).toBe(rb.rooms.find(r => r.kind === 'team').id);
    expect(ra.people.some(p => p.id === b.admin_id)).toBe(true);
    expect((await call(a, 'POST', `/api/superadmin/chat/rooms/${team.id}/messages`, { body: 'صباح الخير' })).status).toBe(200);
    expect((await call(b, 'GET', '/api/superadmin/chat/unread')).json.unread).toBeGreaterThanOrEqual(1);
    expect((await call(a, 'GET', '/api/superadmin/chat/unread')).json.unread).toBe(0); // اللي بعت مش بيتحسب عليه
    const msgs = (await call(b, 'GET', `/api/superadmin/chat/rooms/${team.id}/messages`)).json;
    expect(msgs.messages.at(-1)).toMatchObject({ body: 'صباح الخير', sender_name: 'أحمد' });
    expect((await call(b, 'GET', '/api/superadmin/chat/unread')).json.unread).toBe(0);
    const inc = (await call(b, 'GET', `/api/superadmin/chat/rooms/${team.id}/messages?after=${msgs.messages.at(-1).id}`)).json;
    expect(inc.messages).toEqual([]);
  });

  it('private chat is only for the two people (even the owner cannot read it)', async () => {
    const a = await mkAdmin('أحمد'), b = await mkAdmin('سارة'), c = await mkAdmin('كريم'), owner = await mkAdmin('المالك', 'owner');
    const dm = (await call(a, 'POST', '/api/superadmin/chat/rooms', { kind: 'dm', with: b.admin_id })).json;
    const again = (await call(b, 'POST', '/api/superadmin/chat/rooms', { kind: 'dm', with: a.admin_id })).json;
    expect(again.id).toBe(dm.id); // نفس الغرفة من الطرفين
    await call(a, 'POST', `/api/superadmin/chat/rooms/${dm.id}/messages`, { body: 'سر' });
    expect((await call(c, 'GET', `/api/superadmin/chat/rooms/${dm.id}/messages`)).status).toBe(404);
    expect((await call(owner, 'GET', `/api/superadmin/chat/rooms/${dm.id}/messages`)).status).toBe(404);
    expect((await call(c, 'POST', `/api/superadmin/chat/rooms/${dm.id}/messages`, { body: 'x' })).status).toBe(404);
    const list = (await call(b, 'GET', '/api/superadmin/chat/rooms')).json.rooms.find(r => r.id === dm.id);
    expect(list).toMatchObject({ kind: 'dm', dm_with: a.admin_id, unread: 1 });
    expect((await call(a, 'POST', '/api/superadmin/chat/rooms', { kind: 'dm', with: a.admin_id })).status).toBe(400);
    const seen = (await call(a, 'GET', `/api/superadmin/chat/rooms/${dm.id}/messages`)).json;
    expect(seen.peers[0].last_read_id).toBe(0); // سارة لسه ما قرتش
    await call(b, 'GET', `/api/superadmin/chat/rooms/${dm.id}/messages`);
    expect((await call(a, 'GET', `/api/superadmin/chat/rooms/${dm.id}/messages`)).json.peers[0].last_read_id).toBeGreaterThan(0);
  });

  it('groups: members only, creator adds, validation, delete rules, limits', async () => {
    const a = await mkAdmin('أحمد'), b = await mkAdmin('سارة'), c = await mkAdmin('كريم');
    expect((await call(a, 'POST', '/api/superadmin/chat/rooms', { kind: 'group', name: '', member_ids: [b.admin_id] })).status).toBe(400);
    expect((await call(a, 'POST', '/api/superadmin/chat/rooms', { kind: 'group', name: 'سيلز', member_ids: [] })).status).toBe(400);
    const g = (await call(a, 'POST', '/api/superadmin/chat/rooms', { kind: 'group', name: 'سيلز', member_ids: [b.admin_id] })).json;
    expect((await call(c, 'GET', `/api/superadmin/chat/rooms/${g.id}/messages`)).status).toBe(404);
    expect((await call(b, 'POST', `/api/superadmin/chat/rooms/${g.id}/members`, { member_ids: [c.admin_id] })).status).toBe(403);
    expect((await call(a, 'POST', `/api/superadmin/chat/rooms/${g.id}/members`, { member_ids: [c.admin_id] })).status).toBe(200);
    expect((await call(c, 'GET', `/api/superadmin/chat/rooms/${g.id}/messages`)).status).toBe(200);
    const sent = (await call(a, 'POST', `/api/superadmin/chat/rooms/${g.id}/messages`, { body: 'اجتماع الساعة 5' })).json;
    expect((await call(b, 'DELETE', `/api/superadmin/chat/messages/${sent.id}`)).status).toBe(403);
    expect((await call(a, 'POST', `/api/superadmin/chat/rooms/${g.id}/messages`, { body: '   ' })).status).toBe(400);
    expect((await call(a, 'POST', `/api/superadmin/chat/rooms/${g.id}/messages`, { body: 'x'.repeat(2001) })).status).toBe(400);
    expect((await call(a, 'DELETE', `/api/superadmin/chat/messages/${sent.id}`)).status).toBe(200);
    const after = (await call(b, 'GET', `/api/superadmin/chat/rooms/${g.id}/messages`)).json.messages.find(m => m.id === sent.id);
    expect(after).toMatchObject({ deleted: true, body: null });
  });

  it('rate-limits floods', async () => {
    const a = await mkAdmin('سبام'), b = await mkAdmin('زميل');
    const dm = (await call(a, 'POST', '/api/superadmin/chat/rooms', { kind: 'dm', with: b.admin_id })).json;
    let last;
    for (let i = 0; i < 17; i++) last = await call(a, 'POST', `/api/superadmin/chat/rooms/${dm.id}/messages`, { body: 'm' + i });
    expect(last.status).toBe(429);
  });
});

// worker/routes/sa-chat.js
// 💬 شات فريق الإدارة: غرفة «الفريق كله» + مجموعات + رسايل خاصة بين اتنين.
// الخاص مش بيظهر لحد غير الاتنين (حتى المالك). التحديث بالـ polling (مفيش اتصال مفتوح).

import { ok, fail } from '../lib/response.js';
import { toInt, safeJson } from '../lib/validation.js';

const P = '/api/superadmin/chat';
const MAX_LEN = 2000;

export const routes = [
  { method: 'GET',    path: `${P}/rooms`,                                          handler: listRooms },
  { method: 'POST',   path: `${P}/rooms`,                                          handler: createRoom },
  { method: 'GET',    path: `${P}/unread`,                                         handler: unreadTotal },
  { method: 'GET',    path: /^\/api\/superadmin\/chat\/rooms\/(\d+)\/messages$/,    handler: getMessages },
  { method: 'POST',   path: /^\/api\/superadmin\/chat\/rooms\/(\d+)\/messages$/,    handler: sendMessage },
  { method: 'POST',   path: /^\/api\/superadmin\/chat\/rooms\/(\d+)\/members$/,     handler: addMembers },
  { method: 'DELETE', path: /^\/api\/superadmin\/chat\/messages\/(\d+)$/,           handler: deleteMessage },
];

// ---------- helpers ----------
async function touchPresence(env, adminId) {
  await env.DB.prepare(
    `INSERT INTO sa_chat_presence (admin_id, seen_at) VALUES (?, datetime('now'))
     ON CONFLICT(admin_id) DO UPDATE SET seen_at = excluded.seen_at WHERE sa_chat_presence.seen_at < datetime('now','-20 seconds')`
  ).bind(adminId).run().catch(() => {});
}

async function teamRoomId(env) {
  await env.DB.prepare(`INSERT OR IGNORE INTO sa_chat_rooms (kind, name, dm_key) VALUES ('team', 'الفريق كله', 'all')`).run();
  return (await env.DB.prepare(`SELECT id FROM sa_chat_rooms WHERE dm_key = 'all'`).first()).id;
}

// أول انضمام: نبدأ من آخر رسالة (من غير ما نغرقه بقديم)
async function joinRoom(env, roomId, adminId) {
  await env.DB.prepare(
    `INSERT OR IGNORE INTO sa_chat_members (room_id, admin_id, last_read_id)
     VALUES (?, ?, COALESCE((SELECT MAX(id) FROM sa_chat_messages WHERE room_id = ?), 0))`
  ).bind(roomId, adminId, roomId).run();
}

async function activeAdmins(env) {
  const { results } = await env.DB.prepare(
    `SELECT id, full_name, job_title, role FROM super_admins WHERE active = 1 OR active IS NULL ORDER BY (role = 'owner') DESC, id`
  ).all();
  return results || [];
}

async function membership(env, roomId, adminId) {
  const room = await env.DB.prepare('SELECT id, kind, name, dm_key, created_by FROM sa_chat_rooms WHERE id = ?').bind(roomId).first();
  if (!room) return null;
  if (room.kind === 'team') await joinRoom(env, roomId, adminId); // الكل أعضاء في غرفة الفريق
  const m = await env.DB.prepare('SELECT last_read_id FROM sa_chat_members WHERE room_id = ? AND admin_id = ?').bind(roomId, adminId).first();
  return m ? { room, m } : null;
}

// ---------- rooms ----------
async function listRooms({ env, superAdmin }) {
  const me = superAdmin.admin_id;
  await touchPresence(env, me);
  await joinRoom(env, await teamRoomId(env), me);
  const { results: rooms } = await env.DB.prepare(
    `SELECT r.id, r.kind, r.name, r.dm_key, r.created_by, m.last_read_id,
       (SELECT COUNT(*) FROM sa_chat_messages x WHERE x.room_id = r.id AND x.id > m.last_read_id AND x.sender_id != ? AND x.deleted_at IS NULL) AS unread,
       (SELECT id FROM sa_chat_messages x WHERE x.room_id = r.id ORDER BY x.id DESC LIMIT 1) AS last_id
     FROM sa_chat_rooms r JOIN sa_chat_members m ON m.room_id = r.id AND m.admin_id = ?`
  ).bind(me, me).all();
  const ids = (rooms || []).map(r => r.id);
  const last = {}, members = {};
  if (ids.length) {
    const marks = ids.map(() => '?').join(',');
    const lm = await env.DB.prepare(
      `SELECT x.id, x.room_id, x.sender_id, x.created_at, CASE WHEN x.deleted_at IS NOT NULL THEN NULL ELSE x.body END AS body, x.deleted_at
       FROM sa_chat_messages x WHERE x.id IN (SELECT MAX(id) FROM sa_chat_messages WHERE room_id IN (${marks}) GROUP BY room_id)`
    ).bind(...ids).all();
    for (const r of lm.results || []) last[r.room_id] = { sender_id: r.sender_id, body: r.body ? String(r.body).slice(0, 120) : null, deleted: !!r.deleted_at, created_at: r.created_at };
    const mm = await env.DB.prepare(`SELECT room_id, admin_id FROM sa_chat_members WHERE room_id IN (${marks}) AND room_id IN (SELECT id FROM sa_chat_rooms WHERE kind = 'group')`).bind(...ids).all();
    for (const r of mm.results || []) (members[r.room_id] ||= []).push(r.admin_id);
  }
  const people = await activeAdmins(env);
  const { results: pres } = await env.DB.prepare(`SELECT admin_id FROM sa_chat_presence WHERE seen_at >= datetime('now','-60 seconds')`).all();
  const online = new Set((pres || []).map(p => p.admin_id));
  const out = (rooms || []).map(r => {
    let dm_with = null;
    if (r.kind === 'dm') { const [a, b] = r.dm_key.split(':').map(Number); dm_with = a === me ? b : a; }
    return { id: r.id, kind: r.kind, name: r.name, dm_with, members: members[r.id] || null, unread: r.unread || 0, last: last[r.id] || null, last_id: r.last_id || 0, created_by: r.created_by };
  }).sort((a, b) => (b.last?.created_at || '').localeCompare(a.last?.created_at || '') || a.id - b.id);
  // غرفة الفريق دايماً فوق
  out.sort((a, b) => (b.kind === 'team') - (a.kind === 'team'));
  return ok(env, { me, rooms: out, people: people.map(p => ({ ...p, online: online.has(p.id) || p.id === me })) });
}

async function createRoom({ request, env, superAdmin }) {
  const me = superAdmin.admin_id;
  const b = await safeJson(request);
  if (!b) return fail(env, 'JSON غلط', 400);
  const people = await activeAdmins(env);
  const valid = new Set(people.map(p => p.id));
  if (b.kind === 'dm') {
    const other = toInt(b.with);
    if (!other || other === me || !valid.has(other)) return fail(env, 'اختار زميل', 400);
    const key = `${Math.min(me, other)}:${Math.max(me, other)}`;
    await env.DB.prepare(`INSERT OR IGNORE INTO sa_chat_rooms (kind, dm_key, created_by) VALUES ('dm', ?, ?)`).bind(key, me).run();
    const room = await env.DB.prepare('SELECT id FROM sa_chat_rooms WHERE dm_key = ?').bind(key).first();
    await joinRoom(env, room.id, me); await joinRoom(env, room.id, other);
    return ok(env, { id: room.id });
  }
  if (b.kind === 'group') {
    const name = String(b.name || '').trim().slice(0, 60);
    if (!name) return fail(env, 'اكتب اسم المجموعة', 400);
    const ids = [...new Set((Array.isArray(b.member_ids) ? b.member_ids : []).map(toInt).filter(x => x && valid.has(x) && x !== me))].slice(0, 50);
    if (!ids.length) return fail(env, 'اختار عضو واحد على الأقل', 400);
    const r = await env.DB.prepare(`INSERT INTO sa_chat_rooms (kind, name, created_by) VALUES ('group', ?, ?)`).bind(name, me).run();
    const id = r.meta.last_row_id;
    await env.DB.batch([me, ...ids].map(a => env.DB.prepare(`INSERT OR IGNORE INTO sa_chat_members (room_id, admin_id, last_read_id) VALUES (?, ?, 0)`).bind(id, a)));
    return ok(env, { id });
  }
  return fail(env, 'نوع الغرفة غلط', 400);
}

async function addMembers({ request, env, params, superAdmin }) {
  const id = toInt(params[0]);
  const b = await safeJson(request);
  const mem = await membership(env, id, superAdmin.admin_id);
  if (!mem || !b) return fail(env, 'الغرفة مش موجودة', 404);
  if (mem.room.kind !== 'group') return fail(env, 'الإضافة للمجموعات بس', 400);
  if (mem.room.created_by !== superAdmin.admin_id && !superAdmin.isOwner) return fail(env, 'صاحب المجموعة بس هو اللي يضيف', 403);
  const valid = new Set((await activeAdmins(env)).map(p => p.id));
  const ids = [...new Set((Array.isArray(b.member_ids) ? b.member_ids : []).map(toInt).filter(x => x && valid.has(x)))];
  if (!ids.length) return fail(env, 'اختار موظفين', 400);
  for (const a of ids) await joinRoom(env, id, a);
  return ok(env, { added: ids.length });
}

// ---------- messages ----------
async function unreadTotal({ env, superAdmin }) {
  await touchPresence(env, superAdmin.admin_id);
  await joinRoom(env, await teamRoomId(env), superAdmin.admin_id);
  const r = await env.DB.prepare(
    `SELECT COUNT(*) AS c FROM sa_chat_messages x JOIN sa_chat_members m ON m.room_id = x.room_id AND m.admin_id = ?
     WHERE x.id > m.last_read_id AND x.sender_id != ? AND x.deleted_at IS NULL`
  ).bind(superAdmin.admin_id, superAdmin.admin_id).first();
  return ok(env, { unread: r?.c || 0 });
}

async function getMessages({ env, params, url, superAdmin }) {
  const roomId = toInt(params[0]), me = superAdmin.admin_id;
  const mem = await membership(env, roomId, me);
  if (!mem) return fail(env, 'الغرفة مش موجودة', 404);
  await touchPresence(env, me);
  const after = toInt(url.searchParams.get('after')) || 0;
  const before = toInt(url.searchParams.get('before')) || 0;
  const limit = Math.min(100, Math.max(1, toInt(url.searchParams.get('limit')) || 50));
  const sel = `SELECT x.id, x.sender_id, CASE WHEN x.deleted_at IS NOT NULL THEN NULL ELSE x.body END AS body, x.deleted_at, x.created_at,
                      COALESCE(sa.full_name, sa.email) AS sender_name
               FROM sa_chat_messages x LEFT JOIN super_admins sa ON sa.id = x.sender_id WHERE x.room_id = ?`;
  let rows;
  if (after) rows = (await env.DB.prepare(`${sel} AND x.id > ? ORDER BY x.id ASC LIMIT 100`).bind(roomId, after).all()).results || [];
  else if (before) rows = ((await env.DB.prepare(`${sel} AND x.id < ? ORDER BY x.id DESC LIMIT ?`).bind(roomId, before, limit).all()).results || []).reverse();
  else rows = ((await env.DB.prepare(`${sel} ORDER BY x.id DESC LIMIT ?`).bind(roomId, limit).all()).results || []).reverse();
  if (!before && rows.length) {
    const top = rows[rows.length - 1].id;
    await env.DB.prepare('UPDATE sa_chat_members SET last_read_id = MAX(last_read_id, ?) WHERE room_id = ? AND admin_id = ?').bind(top, roomId, me).run();
  }
  const { results: peers } = await env.DB.prepare('SELECT admin_id, last_read_id FROM sa_chat_members WHERE room_id = ? AND admin_id != ?').bind(roomId, me).all();
  return ok(env, { messages: rows.map(r => ({ ...r, deleted: !!r.deleted_at, deleted_at: undefined })), peers: peers || [], has_more: !after && rows.length >= limit });
}

async function sendMessage({ request, env, params, superAdmin }) {
  const roomId = toInt(params[0]), me = superAdmin.admin_id;
  const b = await safeJson(request);
  const mem = await membership(env, roomId, me);
  if (!mem || !b) return fail(env, 'الغرفة مش موجودة', 404);
  const body = String(b.body || '').replace(/\r\n/g, '\n').trim();
  if (!body) return fail(env, 'الرسالة فاضية', 400);
  if (body.length > MAX_LEN) return fail(env, `الرسالة أطول من ${MAX_LEN} حرف`, 400);
  const recent = await env.DB.prepare(`SELECT COUNT(*) AS c FROM sa_chat_messages WHERE sender_id = ? AND created_at >= datetime('now','-10 seconds')`).bind(me).first();
  if ((recent?.c || 0) >= 15) return fail(env, 'براحة شوية، ابعت بعد ثواني', 429);
  const r = await env.DB.prepare('INSERT INTO sa_chat_messages (room_id, sender_id, body) VALUES (?, ?, ?)').bind(roomId, me, body).run();
  const id = r.meta.last_row_id;
  // اللي بيبعت يبقى قرا لحد رسالته، وغرفة الفريق: نضمن كل الفريق أعضاء عشان يوصلهم عدّاد الجديد
  await env.DB.prepare('UPDATE sa_chat_members SET last_read_id = MAX(last_read_id, ?) WHERE room_id = ? AND admin_id = ?').bind(id, roomId, me).run();
  if (mem.room.kind === 'team') {
    await env.DB.prepare(
      `INSERT OR IGNORE INTO sa_chat_members (room_id, admin_id, last_read_id) SELECT ?, id, ? - 1 FROM super_admins WHERE (active = 1 OR active IS NULL)`
    ).bind(roomId, id).run();
  }
  await touchPresence(env, me);
  return ok(env, { id });
}

async function deleteMessage({ env, params, superAdmin }) {
  const id = toInt(params[0]);
  const msg = await env.DB.prepare('SELECT id, sender_id, room_id FROM sa_chat_messages WHERE id = ?').bind(id).first();
  if (!msg) return fail(env, 'الرسالة مش موجودة', 404);
  const mem = await membership(env, msg.room_id, superAdmin.admin_id);
  if (!mem) return fail(env, 'الرسالة مش موجودة', 404);
  if (msg.sender_id !== superAdmin.admin_id && !(superAdmin.isOwner && mem.room.kind !== 'dm')) return fail(env, 'تمسح رسايلك بس', 403);
  await env.DB.prepare(`UPDATE sa_chat_messages SET deleted_at = datetime('now') WHERE id = ?`).bind(id).run();
  return ok(env, { deleted: true });
}

// worker/routes/calendar-feed.js
// اشتراك التقويم: رابط سري لكل مستخدم (ICS) يتضاف في Google Calendar / Apple / Outlook بـ «إضافة من رابط».
// فيه: الجلسات، المهام، آخر مواعيد الطعن، آخر أيام التقادم — بنفس صلاحيات ونطاق المستخدم بالظبط.
// الأمان: الرابط 32 بايت عشوائي، بنخزن بصمته (SHA-256) بس، بيظهر مرة واحدة، وينفع يتلغي أو يتجدد.
// أي رابط غلط أو ملغي → نفس الرد (404) + حد لعدد المحاولات من نفس الـ IP عشان محدش يجرّب روابط.
import { ok, fail } from '../lib/response.js';
import { audit } from '../lib/audit.js';
import { safeJson } from '../lib/validation.js';
import { b64url } from '../lib/crypto.js';
import { checkRateLimit } from '../lib/rate-limit.js';
import { getAccess, can, contractScope } from '../lib/permissions.js';
import { checkSubscription } from '../middleware/subscription.js';
import { localDay, addDays } from '../lib/today.js';
import { countryProfile, officeCountry } from '../lib/country.js';
import { icsCalendar } from '../../web/js/ics.js';
import { appealType } from '../../web/js/appeal-deadlines.js';
import { limitationType } from '../../web/js/limitation.js';

export const routes = [
  { method: 'GET',    path: '/api/calendar-feed', handler: status },
  { method: 'POST',   path: '/api/calendar-feed', handler: create },
  { method: 'PATCH',  path: '/api/calendar-feed', handler: settings },
  { method: 'DELETE', path: '/api/calendar-feed', handler: revoke },
];
export const publicRoutes = [
  { method: 'GET', path: /^\/api\/public\/calendar\/([A-Za-z0-9_-]{20,80})\.ics$/, handler: feed },
];

async function sha256Hex(s) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
}
const active = (env, userId) => env.DB.prepare(
  'SELECT id, hide_clients, created_at, last_used_at FROM calendar_feeds WHERE user_id = ? AND revoked_at IS NULL ORDER BY id DESC LIMIT 1'
).bind(userId).first();

async function status({ env, authUser }) {
  const row = await active(env, authUser.user_id);
  return ok(env, row ? { active: true, hide_clients: !!row.hide_clients, created_at: row.created_at, last_used_at: row.last_used_at } : { active: false });
}

// رابط جديد (والقديم بيتلغي) — الرابط بيرجع هنا بس، مرة واحدة
async function create({ request, env, authUser, officeId, url }) {
  const b = (await safeJson(request)) || {};
  const prev = await active(env, authUser.user_id);
  const hide = b.hide_clients !== undefined ? !!b.hide_clients : (prev ? !!prev.hide_clients : true);
  await env.DB.prepare(`UPDATE calendar_feeds SET revoked_at = datetime('now') WHERE user_id = ? AND revoked_at IS NULL`).bind(authUser.user_id).run();
  const token = b64url(crypto.getRandomValues(new Uint8Array(32)));
  await env.DB.prepare('INSERT INTO calendar_feeds (office_id, user_id, token_hash, hide_clients) VALUES (?,?,?,?)')
    .bind(officeId, authUser.user_id, await sha256Hex(token), hide ? 1 : 0).run();
  await audit(env, { office_id: officeId, user_id: authUser.user_id, action: prev ? 'update' : 'create', entity: 'calendar_feed', entity_id: authUser.user_id, request });
  const base = `${url.protocol}//${url.host}`;
  return ok(env, { url: `${base}/api/public/calendar/${token}.ics`, hide_clients: hide }, 201);
}

async function settings({ request, env, authUser, officeId }) {
  const b = await safeJson(request);
  if (!b || b.hide_clients === undefined) return fail(env, 'بيانات غير صالحة', 400);
  const r = await env.DB.prepare('UPDATE calendar_feeds SET hide_clients = ? WHERE user_id = ? AND revoked_at IS NULL')
    .bind(b.hide_clients ? 1 : 0, authUser.user_id).run();
  if (!r.meta.changes) return fail(env, 'مفيش رابط تقويم شغال', 404);
  await audit(env, { office_id: officeId, user_id: authUser.user_id, action: 'update', entity: 'calendar_feed', entity_id: authUser.user_id, request });
  return ok(env, { hide_clients: !!b.hide_clients });
}

async function revoke({ request, env, authUser, officeId }) {
  await env.DB.prepare(`UPDATE calendar_feeds SET revoked_at = datetime('now') WHERE user_id = ? AND revoked_at IS NULL`).bind(authUser.user_id).run();
  await audit(env, { office_id: officeId, user_id: authUser.user_id, action: 'delete', entity: 'calendar_feed', entity_id: authUser.user_id, request });
  return ok(env, { active: false });
}

// ------------------------------------------------------------ الرابط العام
const notFound = () => new Response('Not found', { status: 404, headers: { 'cache-control': 'no-store', 'x-robots-tag': 'noindex' } });

async function feed({ request, env, params }) {
  const ip = request.headers.get('cf-connecting-ip') || 'x';
  const hash = await sha256Hex(params[0]);
  let row = null;
  try {
    row = await env.DB.prepare(
      `SELECT f.id, f.office_id, f.user_id, f.hide_clients, f.last_used_at, u.role, u.active
       FROM calendar_feeds f JOIN users u ON u.id = f.user_id AND u.office_id = f.office_id
       WHERE f.token_hash = ? AND f.revoked_at IS NULL`
    ).bind(hash).first();
  } catch { row = null; }
  if (!row || row.active === 0) {
    // محاولات روابط غلط من نفس المكان: بعد 30 في الساعة بنقفل عليه (نفس الرد 404 عشان ما يعرفش الفرق)
    if (!(await checkRateLimit(env, 'calmiss:' + ip, 30, 3600))) return new Response('Too many requests', { status: 429 });
    return notFound();
  }
  // برامج التقويم بتسحب كل كام ساعة؛ 60 مرة في الساعة للرابط الواحد كفاية جداً
  if (!(await checkRateLimit(env, 'calfeed:' + row.id, 60, 3600))) return new Response('Too many requests', { status: 429 });
  // المكتب مقفول (اشتراك خلص) → التقويم ما بيتحدثش
  if (await checkSubscription(env, row.office_id)) return notFound();

  const authUser = { user_id: row.user_id, office_id: row.office_id, role: row.role };
  const access = await getAccess(env, authUser);
  const country = await officeCountry(env, row.office_id);
  const tz = countryProfile(country)?.timezone || 'Africa/Cairo';
  const today = localDay(tz);
  const from = addDays(today, -30);
  const assigned = access?.scope === 'assigned';
  const mine = col => (assigned ? ` AND ${col} IN (SELECT case_id FROM case_members WHERE user_id = ? AND office_id = ?)` : '');
  const mb = assigned ? [row.user_id, row.office_id] : [];
  const hide = !!row.hide_clients;
  const who = c => (!hide && c ? ` — ${c}` : '');
  const events = [];

  if (can(access, 'agenda.view')) {
    const { results } = await env.DB.prepare(
      `SELECT s.id, s.session_date, s.session_time, c.case_number, c.court, cl.name AS client_name
       FROM sessions s JOIN cases c ON c.id = s.case_id AND c.office_id = ? AND c.deleted_at IS NULL
       LEFT JOIN clients cl ON cl.id = c.client_id
       WHERE date(s.session_date) BETWEEN date(?) AND date(?)${mine('s.case_id')}
       ORDER BY s.session_date LIMIT 1500`
    ).bind(row.office_id, from, addDays(today, 400), ...mb).all();
    for (const s of results || []) {
      events.push({
        uid: `session-${s.id}@mowakkil`, date: String(s.session_date).slice(0, 10), time: s.session_time || null,
        title: `⚖️ جلسة قضية ${s.case_number || '#'}${who(s.client_name)}`, location: s.court || '', alarms: [1],
      });
    }
  }
  if (can(access, 'tasks.view')) {
    const { results } = await env.DB.prepare(
      `SELECT t.id, t.title, t.due_date, c.case_number FROM tasks t LEFT JOIN cases c ON c.id = t.case_id
       WHERE t.office_id = ? AND t.status != 'منجزة' AND t.due_date IS NOT NULL AND t.due_date >= ?
         AND t.id NOT IN (SELECT task_id FROM judgments WHERE task_id IS NOT NULL AND office_id = ?)
         AND t.id NOT IN (SELECT task_id FROM limitations WHERE task_id IS NOT NULL AND office_id = ?)
         ${assigned ? 'AND (t.case_id IS NULL OR t.case_id IN (SELECT case_id FROM case_members WHERE user_id = ? AND office_id = ?))' : ''}
       ORDER BY t.due_date LIMIT 1500`
    ).bind(row.office_id, from, row.office_id, row.office_id, ...mb).all();
    for (const t of results || []) {
      events.push({ uid: `task-${t.id}@mowakkil`, date: String(t.due_date).slice(0, 10), title: `✅ ${t.title}${t.case_number ? ` — قضية ${t.case_number}` : ''}`, alarms: [1] });
    }
  }
  if (can(access, 'cases.view')) {
    const { results: js } = await env.DB.prepare(
      `SELECT j.id, j.deadline, j.appeal_type, c.case_number, c.court, cl.name AS client_name
       FROM judgments j JOIN cases c ON c.id = j.case_id AND c.office_id = j.office_id AND c.deleted_at IS NULL
       LEFT JOIN clients cl ON cl.id = c.client_id
       WHERE j.office_id = ? AND j.status = 'open' AND j.deleted_at IS NULL AND j.deadline >= ?${mine('j.case_id')}
       LIMIT 1000`
    ).bind(row.office_id, from, ...mb).all();
    for (const j of js || []) {
      events.push({
        uid: `judgment-${j.id}@mowakkil`, date: j.deadline,
        title: `⏳ آخر ميعاد ${appealType(j.appeal_type)?.short || 'الطعن'} — قضية ${j.case_number || '#'}${who(j.client_name)}`,
        description: 'محسوب من حاسبة مواعيد الطعن في مُوكِّل — راجع الميعاد بنفسك.', location: j.court || '', alarms: [7, 3, 1],
      });
    }
    const { results: ls } = await env.DB.prepare(
      `SELECT l.id, l.deadline, l.lim_type, l.title, c.case_number
       FROM limitations l LEFT JOIN cases c ON c.id = l.case_id AND c.office_id = l.office_id
       WHERE l.office_id = ? AND l.status = 'open' AND l.state = 'running' AND l.deleted_at IS NULL AND l.deadline >= ?
         AND (l.case_id IS NULL OR c.deleted_at IS NULL)
         ${assigned ? 'AND ((l.case_id IS NULL AND l.created_by = ?) OR l.case_id IN (SELECT case_id FROM case_members WHERE user_id = ? AND office_id = ?))' : ''}
       LIMIT 1000`
    ).bind(row.office_id, from, ...(assigned ? [row.user_id, row.user_id, row.office_id] : [])).all();
    for (const l of ls || []) {
      // عنوان المتابعة ممكن يكون فيه اسم موكل — لو «إخفاء الأسماء» شغال بنكتفي بنوع الحق والقضية
      const label = hide ? (limitationType(l.lim_type)?.label || 'حق') : l.title;
      events.push({
        uid: `limitation-${l.id}@mowakkil`, date: l.deadline,
        title: `⌛ آخر يوم قبل التقادم — ${label}${l.case_number ? ` — قضية ${l.case_number}` : ''}`,
        description: 'محسوب من حاسبة التقادم في مُوكِّل — راجع المدة بنفسك.', alarms: [30, 7, 1],
      });
    }
  }

  // مواعيد العقود (حسابات الشركات بس) — «إخفاء الأسماء» بيشيل اسم الطرف التاني
  if (access?.orgType === 'company' && can(access, 'cases.view')) {
    const ks = contractScope(access, authUser, 'k');
    const { results: cs } = await env.DB.prepare(
      `SELECT k.id, k.title, k.counterparty, k.end_date, k.notice_date, k.auto_renew FROM contracts k
       WHERE k.office_id = ? AND k.deleted_at IS NULL AND k.status NOT IN ('expired', 'terminated')
         AND (k.end_date >= ? OR k.notice_date >= ?)${ks.sql}
       LIMIT 1000`
    ).bind(row.office_id, from, from, ...ks.binds).all().catch(() => ({ results: [] }));
    for (const k of cs || []) {
      const name = `${k.title}${!hide && k.counterparty ? ` — ${k.counterparty}` : ''}`;
      if (k.end_date && k.end_date >= from) {
        events.push({ uid: `contract-end-${k.id}@mowakkil`, date: k.end_date,
          title: `📑 ${k.auto_renew ? 'تجديد تلقائي' : 'نهاية عقد'}: ${name}`, alarms: [30, 7, 1] });
      }
      if (k.notice_date && k.notice_date >= from) {
        events.push({ uid: `contract-notice-${k.id}@mowakkil`, date: k.notice_date,
          title: `📮 آخر يوم لإخطار عدم التجديد: ${name}`, description: 'بعد اليوم ده العقد بيتجدد لوحده.', alarms: [14, 7, 1] });
      }
    }
  }

  if (!row.last_used_at || Date.parse(String(row.last_used_at).replace(' ', 'T') + 'Z') < Date.now() - 3600_000) {
    await env.DB.prepare(`UPDATE calendar_feeds SET last_used_at = datetime('now') WHERE id = ?`).bind(row.id).run().catch(() => {});
  }
  return new Response(icsCalendar(events, { name: 'مُوكِّل — الجلسات والمواعيد', timeZone: tz }), {
    headers: {
      'content-type': 'text/calendar; charset=utf-8', 'content-disposition': 'inline; filename="mowakkil.ics"',
      'cache-control': 'private, max-age=900', 'x-robots-tag': 'noindex', 'referrer-policy': 'no-referrer',
    },
  });
}

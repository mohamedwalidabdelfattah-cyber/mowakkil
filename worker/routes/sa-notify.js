// worker/routes/sa-notify.js — إشعارات الفريق وإعدادات تنبيهات التجديد
import { ok, fail } from '../lib/response.js';
import { audit } from '../lib/audit.js';
import { safeJson } from '../lib/validation.js';
import { pushConfigured } from '../services/web-push.js';
import { sendToAdmin } from '../services/team-push.js';
import { NOTIFY_KEY, loadNotifySettings, sanitizeNotify, STEP_IDS, CUSTOMER_MESSAGES } from '../lib/renewal-settings.js';
import { RENEWAL_STEPS } from '../services/renewal-followups.js';

const P = '/api/superadmin/notify';
export const routes = [
  { method: 'GET',  path: `${P}/push`,             handler: pushInfo },
  { method: 'POST', path: `${P}/push/subscribe`,   handler: pushSubscribe },
  { method: 'POST', path: `${P}/push/unsubscribe`, handler: pushUnsubscribe },
  { method: 'POST', path: `${P}/push/test`,        handler: pushTest },
  { method: 'GET',  path: `${P}/settings`,         handler: getSettings },
  { method: 'PUT',  path: `${P}/settings`,         handler: putSettings },
];

const okEndpoint = (u) => { try { const x = new URL(u); return x.protocol === 'https:'; } catch { return false; } };

async function pushInfo({ env, superAdmin }) {
  const c = await env.DB.prepare('SELECT COUNT(*) AS n FROM sa_push_subscriptions WHERE admin_id = ?').bind(superAdmin.admin_id).first();
  return ok(env, { configured: pushConfigured(env), public_key: env.VAPID_PUBLIC_KEY || null, devices: c?.n || 0 });
}

async function pushSubscribe({ request, env, superAdmin }) {
  if (!pushConfigured(env)) return fail(env, 'إشعارات الجهاز مش متاحة دلوقتي', 503);
  const b = await safeJson(request);
  const endpoint = String(b?.endpoint || ''), p256dh = String(b?.keys?.p256dh || ''), auth = String(b?.keys?.auth || '');
  if (!okEndpoint(endpoint) || endpoint.length > 1000 || !/^[\w-]{80,100}$/.test(p256dh) || !/^[\w-]{16,32}$/.test(auth)) return fail(env, 'بيانات الجهاز مش صحيحة', 400);
  const ua = String(request.headers.get('user-agent') || '').slice(0, 200);
  await env.DB.prepare(
    `INSERT INTO sa_push_subscriptions (admin_id, endpoint, p256dh, auth, user_agent) VALUES (?,?,?,?,?)
     ON CONFLICT(endpoint) DO UPDATE SET admin_id = excluded.admin_id, p256dh = excluded.p256dh, auth = excluded.auth, user_agent = excluded.user_agent`
  ).bind(superAdmin.admin_id, endpoint, p256dh, auth, ua).run();
  return ok(env, { subscribed: true });
}

async function pushUnsubscribe({ request, env, superAdmin }) {
  const b = await safeJson(request);
  if (b?.endpoint) await env.DB.prepare('DELETE FROM sa_push_subscriptions WHERE endpoint = ? AND admin_id = ?').bind(String(b.endpoint), superAdmin.admin_id).run();
  else await env.DB.prepare('DELETE FROM sa_push_subscriptions WHERE admin_id = ?').bind(superAdmin.admin_id).run();
  return ok(env, { unsubscribed: true });
}

async function pushTest({ env, superAdmin }) {
  if (!pushConfigured(env)) return fail(env, 'إشعارات الجهاز مش متاحة دلوقتي', 503);
  const r = await sendToAdmin(env, superAdmin.admin_id, { title: '🔔 إشعار تجريبي', body: 'شغّال! هتوصلك تنبيهات المهام والتجديدات على الجهاز ده.', link: '#/work', tag: 'sa-test' });
  if (!r.devices) return fail(env, 'مفيش جهاز مفعّل. فعّل الإشعارات الأول.', 400);
  if (!r.sent) return fail(env, 'الإشعار ما وصلش للجهاز. جرّب تفعّل الإشعارات من جديد.', 502);
  return ok(env, r);
}

async function getSettings({ env }) {
  const steps = [];
  for (const kind of ['paid', 'trial']) for (const s of RENEWAL_STEPS[kind]) steps.push({ id: s.id, kind, left: s.left, task: s.kind, note: s.note });
  // آخر رسايل تلقائية وصلت للعملاء (عشان المالك يشوف إيه اللي اتبعت فعلاً)
  const sent = await env.DB.prepare(
    `SELECT n.title, n.body, n.created_at, COALESCE(o.name_ar, o.name) AS office_name FROM notifications n
     LEFT JOIN offices o ON o.id = n.office_id WHERE n.type = 'subscription_reminder' ORDER BY n.id DESC LIMIT 30`
  ).all();
  return ok(env, {
    settings: await loadNotifySettings(env), steps, messages: CUSTOMER_MESSAGES, sent: sent.results || [],
    channels: { push: pushConfigured(env), telegram: !!env.TELEGRAM_BOT_TOKEN },
  });
}

async function putSettings({ request, env, superAdmin }) {
  const b = await safeJson(request);
  if (!b || typeof b !== 'object') return fail(env, 'بيانات ناقصة', 400);
  const input = b.settings ?? b;
  // حفظ من غير «النصوص» ما يمسحش اللي المالك كتبه قبل كده
  if (input.customer?.messages === undefined) input.customer = { ...input.customer, messages: (await loadNotifySettings(env)).customer.messages };
  const clean = sanitizeNotify(input);
  await env.DB.prepare(
    `INSERT INTO platform_settings (key, value, updated_by, updated_at) VALUES (?,?,?,datetime('now'))
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at`
  ).bind(NOTIFY_KEY, JSON.stringify(clean), superAdmin.admin_id).run();
  await audit(env, { action: 'notify_settings_update', entity: 'platform_settings', entity_id: 0, request, metadata: { by: superAdmin.admin_id, customer: clean.customer.enabled, team: clean.team.enabled, push: clean.team.push } });
  return ok(env, { settings: clean });
}

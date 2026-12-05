// worker/services/push-digest.js
// بيبعت الإشعارات الجديدة على أجهزة المستخدمين (Web Push) — حتى لو التطبيق مقفول.
// بيشتغل مع الفحص الدوري (كل نص ساعة):
//  - لكل مستخدم مشترك بجهاز: الإشعارات الجديدة اللي من حقه ومش قافلها لنفسه ولسه مقراهاش
//  - إشعار واحد للجهاز (لو أكتر من واحد: "3 إشعارات جديدة" + أول 3 عناوين)
//  - ساعات الهدوء (10 م لـ 7 ص بتوقيت القاهرة): بتستنى وتوصل الصبح مع بعض
//  - حد أقصى للإرسال في المرة (حدود Cloudflare على الطلبات الخارجية) — الباقي في المرة الجاية
//
// قراءات D1: جدول المستخدمين المشتركين صغير، والإشعارات بنقراها بالـ id (n.id > آخر واحد اتبعت) مش بالمكتب كله.

import { pushConfigured, sendPush } from './web-push.js';
import { visibility, mutedTypes, NOTIF_TYPES } from '../routes/notifications.js';
import { getAccess } from '../lib/permissions.js';

const MAX_SENDS = 40;   // طلبات خارجية في المرة (الحد 50)
const MAX_USERS = 30;

function cairoHour(d = new Date()) {
  try {
    return Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Cairo', hour: 'numeric', hour12: false }).format(d)) % 24;
  } catch {
    return (d.getUTCHours() + 2) % 24;
  }
}
export const isQuietHour = (h = cairoHour()) => h >= 22 || h < 7;

const clean = (t) => String(t || '').replace(/\s+\n/g, '\n').trim();

export function digestMessage(items) {
  if (items.length === 1) {
    const n = items[0];
    return { title: clean(n.title), body: clean(n.body).slice(0, 300), link: n.link || '', tag: 'mowakkil-' + n.id };
  }
  const lines = items.slice(0, 3).map(n => '• ' + clean(n.title));
  if (items.length > 3) lines.push(`و${items.length - 3} كمان`);
  return { title: `${items.length} إشعارات جديدة`, body: lines.join('\n'), link: 'notifications', tag: 'mowakkil-digest' };
}

export async function pushDigest(env) {
  if (!pushConfigured(env)) return { sent: 0, skipped: 'not-configured' };
  try {
    const top = await env.DB.prepare('SELECT MAX(id) AS m FROM notifications').first();
    const maxId = Number(top?.m || 0);
    if (!maxId) return { sent: 0 };
    const quiet = isQuietHour();

    const { results: users } = await env.DB.prepare(
      `SELECT p.user_id, p.office_id, p.muted, p.last_push_id, u.role
       FROM user_notif_prefs p
       JOIN users u ON u.id = p.user_id AND u.office_id = p.office_id
       WHERE p.last_push_id < ?
         ${quiet ? 'AND p.quiet_hours = 0' : ''}
         AND EXISTS (SELECT 1 FROM push_subscriptions s WHERE s.user_id = p.user_id)
       ORDER BY p.last_push_id
       LIMIT ${MAX_USERS}`
    ).bind(maxId).all();

    let sent = 0;
    for (const u of users || []) {
      if (sent >= MAX_SENDS) break;
      const authUser = { user_id: u.user_id, office_id: u.office_id, role: u.role };
      const access = await getAccess(env, authUser);
      const muted = String(u.muted || '').split(',').filter(Boolean);
      const v = visibility(access, authUser, muted);
      // "+n.office_id" بيخلي SQLite يمشي على نطاق الـ id (الجديد بس) بدل ما يقرا كل إشعارات المكتب
      const vsql = v.sql.replace('n.office_id = ?', '+n.office_id = ?');
      const { results: items } = await env.DB.prepare(
        `SELECT n.id, n.type, n.title, n.body, n.link, n.priority
         FROM notifications n
         LEFT JOIN notification_reads r ON r.notification_id = n.id AND r.user_id = ?
         WHERE n.id > ? AND n.id <= ? AND n.is_read = 0 AND r.read_at IS NULL ${vsql}
         ORDER BY n.id DESC LIMIT 20`
      ).bind(u.user_id, u.last_push_id, maxId, ...v.binds).all();

      const list = (items || []).filter(n => !mutedTypes(muted).includes(n.type) && NOTIF_TYPES[n.type]);
      if (list.length) {
        const msg = digestMessage(list);
        const urgency = list.some(n => n.priority === 'high' || n.priority === 'urgent') ? 'high' : 'normal';
        const { results: subs } = await env.DB.prepare(
          'SELECT id, endpoint, p256dh, auth FROM push_subscriptions WHERE user_id = ? ORDER BY id DESC LIMIT 5'
        ).bind(u.user_id).all();
        for (const sub of subs || []) {
          if (sent >= MAX_SENDS) break;
          const r = await sendPush(env, sub, msg, { urgency });
          sent++;
          if (r.gone) await env.DB.prepare('DELETE FROM push_subscriptions WHERE id = ?').bind(sub.id).run();
          else if (r.ok) await env.DB.prepare(`UPDATE push_subscriptions SET last_ok_at = datetime('now') WHERE id = ?`).bind(sub.id).run();
          else console.warn('push failed', r.status || r.error);
        }
      }
      await env.DB.prepare('UPDATE user_notif_prefs SET last_push_id = ? WHERE user_id = ?').bind(maxId, u.user_id).run();
    }
    return { sent };
  } catch (e) {
    // الجداول لسه مش موجودة (migration 054) أو أي خطأ → منوقفش باقي الفحص الدوري
    console.warn('pushDigest failed:', e.message);
    return { sent: 0, error: e.message };
  }
}

// worker/services/push-digest.js
// بيبعت الإشعارات الجديدة على أجهزة المستخدمين (Web Push) — حتى لو التطبيق مقفول.
// بيشتغل مع الفحص الدوري (كل نص ساعة):
//  - لكل مستخدم مشترك بجهاز: الإشعارات الجديدة اللي من حقه ومش قافلها لنفسه ولسه مقراهاش
//  - إشعار واحد للجهاز (لو أكتر من واحد: "3 إشعارات جديدة" + أول 3 عناوين)
//  - ساعات الهدوء (كل مستخدم بيختارها، الافتراضي 10 م لـ 7 ص بتوقيت القاهرة): بتستنى وتوصل بعدها مع بعض
//  - تذكيرات اليوم (جلسات/مهام/مواعيد/أتعاب — بتتعمل من الـ cron الفجر): بتوصل في الساعة اللي المستخدم اختارها
//    وليها عدّاد لوحدها (last_remind_id) عشان استناها ميأخرش باقي الإشعارات
//  - حد أقصى للإرسال في المرة (حدود Cloudflare على الطلبات الخارجية) — الباقي في المرة الجاية
//
// قراءات D1: جدول المستخدمين المشتركين صغير، والإشعارات بنقراها بالـ id (n.id > آخر واحد اتبعت) مش بالمكتب كله.

import { pushConfigured, sendPush } from './web-push.js';
import { visibility, mutedTypes, NOTIF_TYPES, REMIND_TYPES } from '../routes/notifications.js';
import { getAccess } from '../lib/permissions.js';

const MAX_SENDS = 40;   // طلبات خارجية في المرة (الحد 50)
const MAX_USERS = 30;

export function cairoHour(d = new Date()) {
  try {
    return Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Cairo', hour: 'numeric', hour12: false }).format(d)) % 24;
  } catch {
    return (d.getUTCHours() + 2) % 24;
  }
}
/** الساعة بتوقيت الرياض (للمكاتب السعودية: ساعات الهدوء وميعاد التذكيرات بتوقيتهم) */
export function riyadhHour(d = new Date()) {
  try {
    return Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Riyadh', hour: 'numeric', hour12: false }).format(d)) % 24;
  } catch {
    return (d.getUTCHours() + 3) % 24;
  }
}
/** الساعة h جوه ساعات الهدوء [from, to)؟ (لو from > to يبقى بتعدّي نص الليل؛ from = to يعني مفيش) */
export const inQuiet = (h, from = 22, to = 7) =>
  from === to ? false : from > to ? (h >= from || h < to) : (h >= from && h < to);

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

/**
 * officeIds: لو اتبعتت → مستخدمين المكاتب دي بس (إرسال فوري بعد طلب عمل إشعار). من غيرها → الفحص الدوري.
 * now: للاختبارات بس.
 */
export async function pushDigest(env, { officeIds = null, now = new Date() } = {}) {
  if (!pushConfigured(env)) return { sent: 0, skipped: 'not-configured' };
  // ملخص مهام الفريق على أجهزتهم (مرة في اليوم لكل موظف) — بس من الفحص الدوري مش من طلب عادي
  if (!officeIds) { try { const { pushTeamDigest } = await import('./team-push.js'); await pushTeamDigest(env, { now }); } catch (e) { console.warn('team push failed', e.message); } }
  try {
    const top = await env.DB.prepare('SELECT MAX(id) AS m FROM notifications').first();
    const maxId = Number(top?.m || 0);
    if (!maxId) return { sent: 0 };
    const hEG = cairoHour(now), hSA = riyadhHour(now);
    const RT = REMIND_TYPES.map(t => `'${t}'`).join(',');

    // مين عنده حاجة توصله دلوقتي: إشعارات عادية وهو مش في ساعات الهدوء، أو تذكيرات وجه ميعادها
    // ?1 = آخر إشعار، ?2 = الساعة دلوقتي بتوقيت القاهرة، ?3 = بتوقيت الرياض (حسب دولة المكتب)
    const H = `(CASE WHEN os.country = 'SA' THEN ?3 ELSE ?2 END)`;
    const due = `(
        (p.last_push_id < ?1 AND (p.quiet_hours = 0 OR NOT (CASE
            WHEN p.quiet_from > p.quiet_to THEN (${H} >= p.quiet_from OR ${H} < p.quiet_to)
            WHEN p.quiet_from < p.quiet_to THEN (${H} >= p.quiet_from AND ${H} < p.quiet_to)
            ELSE 0 END)))
        OR (p.last_remind_id < ?1 AND ${H} >= p.remind_hour))`;
    const COLS = 'p.user_id, p.office_id, p.muted, p.last_push_id, p.last_remind_id, p.quiet_hours, p.quiet_from, p.quiet_to, p.remind_hour, u.role, os.country';

    let sent = 0;
    // الفحص الدوري: لحد 4 دفعات (120 مستخدم) في المرة — تذكيرات الصبح بتوصل لناس كتير مع بعض
    for (let batch = 0; batch < (officeIds?.length ? 1 : 4) && sent < MAX_SENDS; batch++) {
      let users;
      if (officeIds?.length) {
        const ids = officeIds.slice(0, 20);
        // بنبدأ من أجهزة المكتب (فهرس idx_push_subs_office) — مكتب مفيهوش أجهزة = قراءة صفر صفوف تقريباً
        ({ results: users } = await env.DB.prepare(
          `SELECT DISTINCT ${COLS}
           FROM push_subscriptions s
           JOIN user_notif_prefs p ON p.user_id = s.user_id
           JOIN users u ON u.id = p.user_id AND u.office_id = p.office_id
           LEFT JOIN office_settings os ON os.office_id = p.office_id
           WHERE s.office_id IN (${ids.map((_, i) => '?' + (i + 4)).join(',')}) AND ${due}
           LIMIT ${MAX_USERS}`
        ).bind(maxId, hEG, hSA, ...ids).all());
      } else {
        ({ results: users } = await env.DB.prepare(
          `SELECT ${COLS}
           FROM user_notif_prefs p
           JOIN users u ON u.id = p.user_id AND u.office_id = p.office_id
           LEFT JOIN office_settings os ON os.office_id = p.office_id
           WHERE ${due}
             AND EXISTS (SELECT 1 FROM push_subscriptions s WHERE s.user_id = p.user_id)
           ORDER BY MIN(p.last_push_id, p.last_remind_id)
           LIMIT ${MAX_USERS}`
        ).bind(maxId, hEG, hSA).all());
      }

      for (const u of users || []) {
        if (sent >= MAX_SENDS) break;
        const lp = Number(u.last_push_id), lr = Number(u.last_remind_id);
        const h = u.country === 'SA' ? hSA : hEG;
        const quietNow = Number(u.quiet_hours) === 1 && inQuiet(h, Number(u.quiet_from), Number(u.quiet_to));
        const doRegular = lp < maxId && !quietNow;
        const doRemind = lr < maxId && h >= Number(u.remind_hour);
        if (!doRegular && !doRemind) continue;
        // نحجز الدفعة دي للمستخدم الأول: لو الفحص الدوري والإرسال الفوري اشتغلوا مع بعض، واحد بس يبعت
        const claim = await env.DB.prepare(
          `UPDATE user_notif_prefs SET last_push_id = ?1, last_remind_id = ?2
           WHERE user_id = ?3 AND last_push_id = ?4 AND last_remind_id = ?5`
        ).bind(doRegular ? maxId : lp, doRemind ? maxId : lr, u.user_id, lp, lr).run();
        if (!claim?.meta?.changes) continue;

        const authUser = { user_id: u.user_id, office_id: u.office_id, role: u.role };
        const access = await getAccess(env, authUser);
        const muted = String(u.muted || '').split(',').filter(Boolean);
        const v = visibility(access, authUser, muted);
        // "+n.office_id" بيخلي SQLite يمشي على نطاق الـ id (الجديد بس) بدل ما يقرا كل إشعارات المكتب
        const vsql = v.sql.replace('n.office_id = ?', '+n.office_id = ?');
        const parts = [];
        if (doRegular) parts.push(`(n.id > ${lp} AND n.type NOT IN (${RT}))`);
        if (doRemind) parts.push(`(n.id > ${lr} AND n.type IN (${RT}))`);
        const lo = Math.min(doRegular ? lp : maxId, doRemind ? lr : maxId);
        const { results: items } = await env.DB.prepare(
          `SELECT n.id, n.type, n.title, n.body, n.link, n.priority
           FROM notifications n
           LEFT JOIN notification_reads r ON r.notification_id = n.id AND r.user_id = ?
           WHERE n.id > ? AND n.id <= ? AND (${parts.join(' OR ')})
             AND n.is_read = 0 AND r.read_at IS NULL ${vsql}
           ORDER BY n.id DESC LIMIT 20`
        ).bind(u.user_id, lo, maxId, ...v.binds).all();

        const list = (items || []).filter(n => !mutedTypes(muted).includes(n.type) && NOTIF_TYPES[n.type]);
        if (!list.length) continue;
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
      if ((users || []).length < MAX_USERS) break;
    }
    return { sent };
  } catch (e) {
    // الجداول لسه مش موجودة (migrations 054 / 058) أو أي خطأ → منوقفش باقي الفحص الدوري
    console.warn('pushDigest failed:', e.message);
    return { sent: 0, error: e.message };
  }
}

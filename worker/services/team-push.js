// worker/services/team-push.js — إشعار على جهاز كل موظف (Web Push) بمهامه اليوم: متابعات، تجديدات، عملاء محتملين.
// مرة واحدة في اليوم لكل موظف، من الساعة اللي المالك يحدّدها (الافتراضي 9 ص بتوقيت القاهرة) لحد 9 م.
import { pushConfigured, sendPush } from './web-push.js';
import { loadNotifySettings } from '../lib/renewal-settings.js';

const MAX_SENDS = 30;
const cairoDay = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
const cairoHr = (d) => Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Cairo', hour: 'numeric', hour12: false }).format(d)) % 24;

export async function sendToAdmin(env, adminId, message, opts = {}) {
  const { results } = await env.DB.prepare('SELECT id, endpoint, p256dh, auth FROM sa_push_subscriptions WHERE admin_id = ?').bind(adminId).all();
  let sent = 0;
  for (const s of results || []) {
    const r = await sendPush(env, s, message, opts);
    if (r.ok) { sent++; await env.DB.prepare(`UPDATE sa_push_subscriptions SET last_ok_at = datetime('now') WHERE id = ?`).bind(s.id).run().catch(() => {}); }
    else if (r.gone) await env.DB.prepare('DELETE FROM sa_push_subscriptions WHERE id = ?').bind(s.id).run().catch(() => {});
  }
  return { devices: (results || []).length, sent };
}

export async function pushTeamDigest(env, { now = new Date() } = {}) {
  if (!pushConfigured(env)) return { sent: 0, skipped: 'not-configured' };
  const S = await loadNotifySettings(env);
  if (!S.team.push) return { sent: 0, skipped: 'disabled' };
  const h = cairoHr(now);
  if (h < S.team.push_hour || h >= 21) return { sent: 0, skipped: 'hours' };
  const day = cairoDay(now);
  const { results: agents } = await env.DB.prepare(
    `SELECT DISTINCT p.admin_id FROM sa_push_subscriptions p
     WHERE NOT EXISTS (SELECT 1 FROM sa_push_log l WHERE l.admin_id = p.admin_id AND l.day = ?) LIMIT 20`
  ).bind(day).all();
  let sent = 0;
  for (const a of agents || []) {
    if (sent >= MAX_SENDS) break;
    const t = await env.DB.prepare(
      `SELECT COUNT(*) AS n, SUM(CASE WHEN note LIKE '🔔%' THEN 1 ELSE 0 END) AS renew, SUM(CASE WHEN due_at < ? THEN 1 ELSE 0 END) AS late
       FROM sa_tasks WHERE assigned_to = ? AND status = 'open' AND due_at <= ?`
    ).bind(day, a.admin_id, day).first();
    let leads = 0;
    try {
      leads = (await env.DB.prepare(
        `SELECT COUNT(*) AS n FROM sa_leads WHERE assigned_to = ? AND next_followup_at IS NOT NULL AND next_followup_at <= ? AND status NOT IN ('won','not_interested','wrong_number')`
      ).bind(a.admin_id, day).first())?.n || 0;
    } catch {}
    const total = (t?.n || 0) + leads;
    await env.DB.prepare('INSERT OR IGNORE INTO sa_push_log (admin_id, day) VALUES (?, ?)').bind(a.admin_id, day).run();
    if (!total) continue;
    const parts = [];
    if (t?.n) parts.push(`${t.n} مهمة${t.renew ? ` (${t.renew} تجديد)` : ''}`);
    if (leads) parts.push(`${leads} عميل محتمل للمتابعة`);
    if (t?.late) parts.push(`⚠️ ${t.late} متأخرة`);
    const r = await sendToAdmin(env, a.admin_id, { title: '📋 مهامك النهارده', body: parts.join(' · ') + ' — افتح «شغلي»', link: '#/work', tag: 'sa-tasks' }, { urgency: 'normal' });
    sent += r.sent;
  }
  // سجل المنع بيتنضّف (أكتر من 10 أيام)
  await env.DB.prepare(`DELETE FROM sa_push_log WHERE day < date(?, '-10 day')`).bind(day).run().catch(() => {});
  return { sent };
}

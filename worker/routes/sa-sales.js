// worker/routes/sa-sales.js — 🎯 تحكم المبيعات: هدف المكالمات اليومي، سكريبت المكالمة، ومتابعة الفريق النهارده.
// الإعدادات في platform_settings (من غير جداول جديدة). أرقام النهارده بتجمع المكاتب والمحتملين مع بعض.

import { ok, fail } from '../lib/response.js';
import { safeJson } from '../lib/validation.js';
import { saCan } from '../lib/sa-permissions.js';
import { audit } from '../lib/audit.js';
import { cairoDayStartUtc, cairoToday } from './sa-team.js';

const KEY = 'sales_settings';
const P = '/api/superadmin/sales';
export const routes = [
  { method: 'GET', path: P, handler: overview },
  { method: 'PUT', path: `${P}/settings`, handler: saveSettings },
];

export async function salesSettings(env) {
  const row = await env.DB.prepare('SELECT value FROM platform_settings WHERE key = ?').bind(KEY).first();
  let v = {};
  try { v = JSON.parse(row?.value || '{}'); } catch {}
  return { daily_target: Number(v.daily_target) || 0, script: String(v.script || '') };
}

// رد فعلي من العميل (مش «ما ردّش/مشغول/رسالة»)
const REACHED = ['answered', 'interested', 'not_interested', 'callback', 'subscribed'];

async function todayByAgent(env) {
  const since = cairoDayStartUtc();
  const { results } = await env.DB.prepare(
    `SELECT agent_id, outcome, COUNT(*) AS n, MIN(created_at) AS first_at, MAX(created_at) AS last_at FROM (
       SELECT agent_id, outcome, created_at FROM sa_contacts WHERE created_at >= ?1
       UNION ALL SELECT agent_id, outcome, created_at FROM sa_lead_activities WHERE created_at >= ?1
     ) GROUP BY agent_id, outcome`
  ).bind(since).all();
  const map = new Map();
  for (const r of results || []) {
    const a = map.get(r.agent_id) || { contacts: 0, reached: 0, interested: 0, subscribed: 0, first_at: r.first_at, last_at: r.last_at };
    a.contacts += r.n;
    if (REACHED.includes(r.outcome)) a.reached += r.n;
    if (r.outcome === 'interested') a.interested += r.n;
    if (r.outcome === 'subscribed') a.subscribed += r.n;
    if (r.first_at < a.first_at) a.first_at = r.first_at;
    if (r.last_at > a.last_at) a.last_at = r.last_at;
    map.set(r.agent_id, a);
  }
  return map;
}
const EMPTY = { contacts: 0, reached: 0, interested: 0, subscribed: 0, first_at: null, last_at: null };

async function overview({ env, superAdmin }) {
  const [settings, stats] = await Promise.all([salesSettings(env), todayByAgent(env)]);
  const out = { ...settings, me: stats.get(superAdmin.admin_id) || EMPTY, can_edit: superAdmin.isOwner };
  if (saCan(superAdmin, 'team.monitor')) {
    const today = cairoToday();
    const [members, tasks, leads] = await Promise.all([
      env.DB.prepare(`SELECT id, full_name, job_title, role FROM super_admins WHERE active = 1 OR active IS NULL ORDER BY id`).all(),
      env.DB.prepare(`SELECT assigned_to AS id, SUM(CASE WHEN due_at < ? THEN 1 ELSE 0 END) AS overdue, COUNT(*) AS open FROM sa_tasks WHERE status = 'open' GROUP BY assigned_to`).bind(today).all(),
      env.DB.prepare(`SELECT assigned_to AS id, COUNT(*) AS n, SUM(CASE WHEN status = 'new' THEN 1 ELSE 0 END) AS fresh FROM sa_leads WHERE assigned_to IS NOT NULL GROUP BY assigned_to`).all(),
    ]);
    const t = new Map((tasks.results || []).map(r => [r.id, r])), l = new Map((leads.results || []).map(r => [r.id, r]));
    out.team = (members.results || []).map(m => ({
      id: m.id, name: m.full_name, job_title: m.job_title, role: m.role || 'owner', ...(stats.get(m.id) || EMPTY),
      open_tasks: t.get(m.id)?.open || 0, overdue: t.get(m.id)?.overdue || 0, leads: l.get(m.id)?.n || 0, new_leads: l.get(m.id)?.fresh || 0,
    }));
  }
  return ok(env, out);
}

async function saveSettings({ request, env, superAdmin }) {
  const b = await safeJson(request);
  if (!b) return fail(env, 'JSON غلط', 400);
  const target = Math.floor(Number(b.daily_target) || 0);
  if (target < 0 || target > 500) return fail(env, 'الهدف اليومي من 0 لحد 500', 400);
  const value = JSON.stringify({ daily_target: target, script: String(b.script || '').trim().slice(0, 4000) });
  await env.DB.prepare(
    `INSERT INTO platform_settings (key, value, updated_by, updated_at) VALUES (?, ?, ?, datetime('now'))
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at`
  ).bind(KEY, value, superAdmin.admin_id).run();
  await audit(env, { action: 'sales_settings', entity: 'super_admin', entity_id: superAdmin.admin_id, request, metadata: { daily_target: target } });
  return ok(env, { saved: true });
}

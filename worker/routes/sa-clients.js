// worker/routes/sa-clients.js
// 👥 كل العملاء في مكان واحد: المكاتب المسجلة + العملاء المحتملين (Excel)، وكارت العميل بكل تفاصيله.
// نفس نطاق الرؤية الأصلي بالظبط: المكاتب = crmList (offices.view_all أو المتوزّع عليه)،
// المحتملين = المدير يشوف الكل والموظف يشوف المتوزّع عليه بس.

import { ok, fail } from '../lib/response.js';
import { toInt } from '../lib/validation.js';
import { saCan, canSeeOffice, maskContact } from '../lib/sa-permissions.js';
import { routes as teamRoutes, officeHistory, OUTCOMES, CHANNELS, KINDS, cairoToday } from './sa-team.js';
import { LEAD_STATUS, leadScope } from './sa-leads.js';
import { stateFields } from '../services/subscription-control.js';

const P = '/api/superadmin/clients';
export const routes = [
  { method: 'GET', path: P, handler: listClients },
  { method: 'GET', path: /^\/api\/superadmin\/clients\/office\/(\d+)$/, handler: officeCard },
  { method: 'GET', path: /^\/api\/superadmin\/clients\/lead\/(\d+)$/, handler: leadCard },
];

// النتايج اللي بتعبّر عن رأي العميل (آخر واحدة منهم هي رأيه، حتى لو بعدها «ما ردّش»)
const VERDICT = { interested: 'yes', subscribed: 'yes', not_interested: 'no', wrong_number: 'no' };
const LEAD_LIMIT = 5000;

// المرحلة: محتمل ← تجربة ← مشترك ← خلص/موقوف
function officeStage(status) {
  if (status === 'subscribed' || status === 'renew_soon') return 'paid';
  if (['not_started', 'stalled', 'active', 'ending'].includes(status)) return 'trial';
  return 'ended';
}

// كل التواصل على المكاتب (مكالمات + رسايل متابعة) مرتب بالأحدث
async function officeContactMap(env) {
  const [contacts, msgs] = await Promise.all([
    env.DB.prepare(
      `SELECT c.office_id AS id, c.agent_id, c.outcome, c.note, c.created_at, s.full_name AS agent_name
       FROM sa_contacts c LEFT JOIN super_admins s ON s.id = c.agent_id ORDER BY c.created_at DESC, c.id DESC`
    ).all(),
    env.DB.prepare(
      `SELECT f.office_id AS id, f.sent_by AS agent_id, 'sent' AS outcome, NULL AS note, f.sent_at AS created_at, s.full_name AS agent_name
       FROM followup_log f LEFT JOIN super_admins s ON s.id = f.sent_by ORDER BY f.sent_at DESC`
    ).all(),
  ]);
  return groupContacts([...(contacts.results || []), ...(msgs.results || [])]);
}

function groupContacts(list) {
  const map = new Map();
  list.sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
  for (const c of list) {
    let e = map.get(c.id);
    if (!e) map.set(c.id, e = { count: 0, last: c, verdict: '', note: '', agents: new Set() });
    e.count++;
    if (!e.verdict && VERDICT[c.outcome]) e.verdict = VERDICT[c.outcome];
    if (!e.note && c.note) e.note = c.note;
    if (c.agent_id) e.agents.add(c.agent_id);
  }
  return map;
}

const contactFields = (e) => ({
  contacted: !!e, contacts_count: e?.count || 0,
  last_contact_at: e?.last.created_at || null, last_contact_by: e?.last.agent_name || null, last_contact_by_id: e?.last.agent_id || null,
  last_outcome: e?.last.outcome || null, last_outcome_label: e ? OUTCOMES[e.last.outcome] || null : null,
  last_note: e?.note || '', verdict: e?.verdict || '', contacted_by: e ? [...e.agents] : [],
});

async function officeRows(ctx) {
  const { env, superAdmin } = ctx;
  const crm = teamRoutes.find(r => r.method === 'GET' && r.path === '/api/superadmin/crm').handler;
  const body = await (await crm({ ...ctx, url: new URL('https://x/api/superadmin/crm') })).json();
  const d = body.data ?? body;
  const [contacts, tasks, staff] = await Promise.all([
    officeContactMap(env),
    env.DB.prepare(`SELECT id, office_id, assigned_to, kind, note, due_at FROM sa_tasks WHERE status = 'open' ORDER BY due_at, id`).all(),
    env.DB.prepare('SELECT id, full_name FROM super_admins').all(),
  ]);
  const names = new Map((staff.results || []).map(s => [s.id, s.full_name]));
  const open = new Map();
  for (const t of tasks.results || []) {
    if (!open.has(t.office_id)) open.set(t.office_id, []);
    open.get(t.office_id).push({ id: t.id, kind: t.kind, note: t.note, due_at: t.due_at, assigned_to: t.assigned_to, agent_name: names.get(t.assigned_to) || '' });
  }
  return d.rows.map(o => {
    const t = open.get(o.id) || [];
    // ميعاد المتابعة: الأقرب بين ميعاد العميل ومهامه المفتوحة
    const next = [o.next_followup_at?.slice(0, 10), t[0]?.due_at?.slice(0, 10)].filter(Boolean).sort()[0] || null;
    const c = contactFields(contacts.get(o.id));
    if (!c.contacted && o.last_contact_at) Object.assign(c, { contacted: true, last_contact_at: o.last_contact_at, last_outcome: o.last_outcome, last_outcome_label: o.last_outcome_label, verdict: VERDICT[o.last_outcome] || '' });
    return {
      kind: 'office', id: o.id, title: o.office_name, person: o.owner_name, phone: o.owner_phone, email: o.owner_email,
      contact_hidden: o.contact_hidden, country: o.country, created_at: o.created_at,
      stage: officeStage(o.status), segment: o.status, segment_label: o.status_label,
      days_left: o.days_left, used: o.used, plan_label: o.plan_label,
      sub_state: o.sub_state, sub_state_label: o.sub_state_label, sub_end: o.sub_end, sub_days: o.sub_days,
      assigned_to: o.assigned_to || null, assigned_name: o.assigned_name || null,
      next_followup_at: next, tasks: t, stopped: o.stopped, office_note: o.note, ...c,
    };
  });
}

async function leadRows({ env, superAdmin }) {
  const sc = leadScope(superAdmin);
  const [leads, acts] = await Promise.all([
    env.DB.prepare(
      `SELECT l.*, a.full_name AS agent_name FROM sa_leads l LEFT JOIN super_admins a ON a.id = l.assigned_to
       WHERE 1=1${sc.sql} ORDER BY l.id DESC LIMIT ${LEAD_LIMIT}`
    ).bind(...sc.binds).all(),
    env.DB.prepare(
      `SELECT a.lead_id AS id, a.agent_id, a.outcome, a.note, a.created_at, s.full_name AS agent_name
       FROM sa_lead_activities a LEFT JOIN super_admins s ON s.id = a.agent_id ORDER BY a.created_at DESC, a.id DESC`
    ).all(),
  ]);
  const contacts = groupContacts(acts.results || []);
  return (leads.results || []).map(l => {
    const c = contactFields(contacts.get(l.id));
    const closed = ['won', 'not_interested', 'wrong_number'].includes(l.status);
    if (!c.verdict) c.verdict = l.status === 'interested' || l.status === 'won' ? 'yes' : l.status === 'not_interested' || l.status === 'wrong_number' ? 'no' : '';
    if (!c.contacted && l.status !== 'new') c.contacted = true;
    return {
      kind: 'lead', id: l.id, title: l.name || l.company || l.phone || l.email || 'عميل محتمل', person: l.company && l.name ? l.company : '',
      phone: l.phone, email: l.email, country: l.country, city: l.city, created_at: l.created_at,
      stage: 'lead', segment: 'lead_' + l.status, segment_label: LEAD_STATUS[l.status] || l.status,
      assigned_to: l.assigned_to || null, assigned_name: l.agent_name || null,
      next_followup_at: closed ? null : l.next_followup_at?.slice(0, 10) || null, tasks: [], lead_note: l.note, ...c,
    };
  });
}

async function listClients(ctx) {
  const { env, superAdmin } = ctx;
  const [offices, leads] = await Promise.all([officeRows(ctx), leadRows(ctx)]);
  return ok(env, {
    rows: [...offices, ...leads], today: cairoToday(), me: superAdmin.admin_id, kinds: KINDS,
    can: { assign: saCan(superAdmin, 'work.assign'), team: saCan(superAdmin, 'work.assign') || saCan(superAdmin, 'team.monitor'), export: saCan(superAdmin, 'offices.export') },
  });
}

// ===== كارت المكتب: البيانات + الاشتراك + الاستخدام + المستخدمين + السجل =====
async function officeCard(ctx) {
  const { env, params, superAdmin } = ctx;
  const id = toInt(params[0]);
  if (!id || !(await canSeeOffice(env, superAdmin, id))) return fail(env, 'العميل مش موجود', 404);
  const o = await env.DB.prepare(
    `SELECT o.id, COALESCE(o.name_ar, o.name) AS title, o.created_at, o.status AS office_status, o.suspended_reason,
            o.signup_source, o.signup_campaign, COALESCE(o.trial_ends_at, s.trial_ends_at) AS trial_ends_at,
            s.plan, s.status AS sub_status, s.expires_at, s.billing_period, COALESCE(s.amount_paid, 0) AS amount_paid,
            COALESCE(oset.country, 'EG') AS country, f.assigned_to, f.next_followup_at, f.note, f.stopped, a.full_name AS assigned_name
     FROM offices o LEFT JOIN subscriptions s ON s.office_id = o.id
     LEFT JOIN office_settings oset ON oset.office_id = o.id
     LEFT JOIN office_followup f ON f.office_id = o.id
     LEFT JOIN super_admins a ON a.id = f.assigned_to WHERE o.id = ?`
  ).bind(id).first();
  if (!o) return fail(env, 'العميل مش موجود', 404);
  const count = (table) => env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE office_id = ? AND deleted_at IS NULL`).bind(id).first().then(r => r?.n || 0).catch(() => null);
  const [users, cases, clients, lastActivity, hist] = await Promise.all([
    env.DB.prepare(`SELECT full_name, role, phone, email FROM users WHERE office_id = ? ORDER BY (role = 'admin') DESC, id LIMIT 30`).bind(id).all(),
    count('cases'), count('clients'),
    env.DB.prepare('SELECT MAX(created_at) AS t FROM audit_log WHERE office_id = ?').bind(id).first(),
    officeHistory({ ...ctx, params: [String(id)] }).then(r => r.json()),
  ]);
  const h = hist.data ?? hist;
  const people = (users.results || []).map(u => maskContact(superAdmin, u, o.assigned_to));
  // المبلغ المدفوع للي معاه صلاحية الدفع بس
  const office = { ...o, ...stateFields(o) };
  if (!saCan(superAdmin, 'payments.view')) delete office.amount_paid;
  return ok(env, {
    me: superAdmin.admin_id, office, users: people,
    usage: { cases, clients, users: people.length, last_activity_at: lastActivity?.t || null },
    contacts: h.contacts, messages: h.messages, tasks: h.tasks, outcomes: OUTCOMES, channels: CHANNELS, kinds: KINDS,
  });
}

async function leadCard({ env, params, superAdmin }) {
  const id = toInt(params[0]);
  const sc = leadScope(superAdmin);
  const lead = id && await env.DB.prepare(
    `SELECT l.*, a.full_name AS agent_name, b.filename AS batch_name FROM sa_leads l
     LEFT JOIN super_admins a ON a.id = l.assigned_to LEFT JOIN sa_lead_batches b ON b.id = l.batch_id
     WHERE l.id = ?${sc.sql}`
  ).bind(id, ...sc.binds).first();
  if (!lead) return fail(env, 'العميل مش موجود', 404);
  const { results } = await env.DB.prepare(
    `SELECT a.id, a.channel, a.outcome, a.note, a.next_followup_at, a.created_at, s.full_name AS agent_name
     FROM sa_lead_activities a LEFT JOIN super_admins s ON s.id = a.agent_id WHERE a.lead_id = ? ORDER BY a.id DESC LIMIT 100`
  ).bind(id).all();
  return ok(env, { lead, contacts: results || [], statuses: LEAD_STATUS, outcomes: OUTCOMES, channels: CHANNELS });
}

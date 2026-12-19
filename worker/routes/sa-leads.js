// worker/routes/sa-leads.js
// 📥 العملاء المحتملين: استيراد من Excel/CSV (الملف بيتقرا في المتصفح وبيتبعت صفوف)، منع التكرار، توزيع بالتساوي على الفريق، متابعة ونتايج.

import { ok, fail } from '../lib/response.js';
import { audit } from '../lib/audit.js';
import { toInt, safeJson } from '../lib/validation.js';
import { normalizeStoredPhone } from '../lib/phone.js';
import { saCan } from '../lib/sa-permissions.js';
import { OUTCOMES, CHANNELS, cairoToday } from './sa-team.js';

const P = '/api/superadmin/leads';
export const LEAD_STATUS = {
  new: 'جديد', contacted: 'تم التواصل', interested: 'مهتم', callback: 'يكلّمنا تاني',
  not_interested: 'مش مهتم', wrong_number: 'رقم غلط', won: 'اشترك',
};
const OUTCOME_TO_STATUS = {
  answered: 'contacted', no_answer: 'contacted', busy: 'contacted', sent: 'contacted',
  interested: 'interested', callback: 'callback', not_interested: 'not_interested', wrong_number: 'wrong_number', subscribed: 'won',
};
const MAX_ROWS = 2000;
const isDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
const clip = (s, n) => { const v = s == null ? '' : String(s).trim(); return v ? v.slice(0, n) : null; };
const chunks = (a, n) => { const o = []; for (let i = 0; i < a.length; i += n) o.push(a.slice(i, i + n)); return o; };
const manager = (sa) => saCan(sa, 'work.assign') || saCan(sa, 'team.monitor');

export const routes = [
  { method: 'GET',  path: P,                                              handler: listLeads },
  { method: 'GET',  path: `${P}/batches`,                                 handler: listBatches },
  { method: 'POST', path: `${P}/import`,                                  handler: importLeads },
  { method: 'POST', path: `${P}/assign`,                                  handler: assignLeads },
  { method: 'PATCH', path: /^\/api\/superadmin\/leads\/(\d+)$/,           handler: updateLead },
  { method: 'GET',  path: /^\/api\/superadmin\/leads\/(\d+)\/activities$/, handler: leadActivities },
  { method: 'POST', path: /^\/api\/superadmin\/leads\/(\d+)\/activity$/,   handler: logActivity },
  { method: 'POST', path: /^\/api\/superadmin\/leads\/batches\/(\d+)\/undo$/, handler: undoBatch },
  { method: 'POST', path: /^\/api\/superadmin\/leads\/batches\/(\d+)\/delete$/, handler: deleteBatch },
  { method: 'POST', path: `${P}/delete`,                                  handler: deleteLeads },
];

// ---------- تنظيف الصفوف ----------
const AR_DIGITS = { '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4', '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9', '۰': '0', '۱': '1', '۲': '2', '۳': '3', '۴': '4', '۵': '5', '۶': '6', '۷': '7', '۸': '8', '۹': '9' };
const latin = (s) => String(s ?? '').replace(/[٠-٩۰-۹]/g, c => AR_DIGITS[c]);
const SA_WORDS = /السعود|^sa$|ksa|saudi|^966/i;

// تنضيف الرقم: أرقام عربية، 1.01E+9 من Excel، أكتر من رقم في الخانة، 00/+/من غير صفر، مصري/سعودي/دولي.
// بيرجّع { phone, country } أو phone=null لو مش رقم صالح.
export function smartPhone(raw, countryHint) {
  let t = latin(raw).trim();
  if (!t) return { phone: null, country: countryHint || null, empty: true };
  t = t.split(/[\/\\,;،؛\n]| و /)[0].trim();                       // أول رقم لو فيه أكتر من واحد
  if (/^\d(\.\d+)?e\+?\d+$/i.test(t)) t = String(Math.round(Number(t))); // 1.01234567E+9 من Excel
  t = t.replace(/\(0\)/g, '').replace(/\.0+$/, '');
  const plus = /^\s*(\+|00)/.test(t);
  let d = t.replace(/\D/g, '');
  if (!d) return { phone: null, country: countryHint || null };
  if (d.startsWith('00')) d = d.slice(2);
  let country = countryHint || null;
  const fromIntl = plus || (d.length >= 11 && /^(20|966)/.test(d));
  if (fromIntl && d.startsWith('966')) { d = d.replace(/^9660?/, ''); country = 'SA'; if (/^5\d{8}$/.test(d)) return { phone: '+966' + d, country }; return { phone: null, country }; }
  if (fromIntl && d.startsWith('20')) { d = d.slice(2).replace(/^0/, ''); country = 'EG'; if (/^1[0125]\d{8}$/.test(d)) return { phone: '0' + d, country }; if (/^[2-9]\d{7,9}$/.test(d)) return { phone: '0' + d, country }; return { phone: null, country }; }
  if (plus) return d.length >= 8 && d.length <= 15 ? { phone: '+' + d, country: country || 'EG' } : { phone: null, country };
  // محلي من غير كود دولة
  if (/^05\d{8}$/.test(d) || /^5\d{8}$/.test(d)) {                    // سعودي (05xxxxxxxx / 5xxxxxxxx)
    if (country === 'EG') return { phone: null, country };
    return { phone: '+966' + d.replace(/^0/, ''), country: 'SA' };
  }
  if (/^01[0125]\d{8}$/.test(d)) return { phone: d, country: country === 'SA' ? country : 'EG' };   // مصري موبايل
  if (/^1[0125]\d{8}$/.test(d)) return { phone: '0' + d, country: country === 'SA' ? country : 'EG' }; // ناقص الصفر
  if (/^0[2-9]\d{7,9}$/.test(d)) return { phone: d, country: country || 'EG' };                      // أرضي
  if (/^[2-9]\d{7,8}$/.test(d) && country !== 'SA') return { phone: '0' + d, country: 'EG' };       // أرضي ناقص الصفر
  return { phone: null, country };
}

export function cleanRow(r) {
  const emailRaw = clip(r.email, 160)?.toLowerCase() || null;
  const email = emailRaw && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailRaw) ? emailRaw : null;
  const cHint = r.country ? (SA_WORDS.test(String(r.country).trim()) ? 'SA' : 'EG') : null;
  const sp = smartPhone(r.phone, cHint);
  const phone = sp.phone, country = sp.country || cHint || 'EG';
  const hasPhoneInput = !sp.empty;
  const name = clip(r.name, 120);
  const bad = !phone && !email ? (hasPhoneInput || r.email ? 'رقم أو إيميل غلط' : 'مفيش رقم ولا إيميل') : null;
  return { name, phone, email, company: clip(r.company, 120), city: clip(r.city, 80), country, source: clip(r.source, 80), note: clip(r.note, 500), bad };
}

// يرجّع لكل صف: ok | duplicate_file | duplicate_lead | already_customer | invalid
async function classify(env, rows) {
  const clean = rows.map(cleanRow);
  const phones = [...new Set(clean.map(c => c.phone).filter(Boolean))];
  const emails = [...new Set(clean.map(c => c.email).filter(Boolean))];
  const hit = { leadPhone: new Set(), leadEmail: new Set(), userPhone: new Set(), userEmail: new Set() };
  const q = async (sql, list, key, col) => {
    for (const part of chunks(list, 90)) {
      const { results } = await env.DB.prepare(sql.replace('#', part.map(() => '?').join(','))).bind(...part).all();
      for (const r of results || []) if (r[col]) hit[key].add(String(r[col]).toLowerCase());
    }
  };
  await q('SELECT phone FROM sa_leads WHERE phone IN (#)', phones, 'leadPhone', 'phone');
  await q('SELECT email FROM sa_leads WHERE email IN (#)', emails, 'leadEmail', 'email');
  await q('SELECT phone FROM users WHERE phone IN (#)', phones, 'userPhone', 'phone');
  await q('SELECT email FROM users WHERE lower(email) IN (#)', emails, 'userEmail', 'email');
  const seenP = new Set(), seenE = new Set();
  return clean.map(c => {
    if (c.bad) return { ...c, state: 'invalid' };
    if ((c.phone && hit.userPhone.has(c.phone)) || (c.email && hit.userEmail.has(c.email))) return { ...c, state: 'already_customer' };
    if ((c.phone && hit.leadPhone.has(c.phone)) || (c.email && hit.leadEmail.has(c.email))) return { ...c, state: 'duplicate_lead' };
    if ((c.phone && seenP.has(c.phone)) || (c.email && seenE.has(c.email))) return { ...c, state: 'duplicate_file' };
    if (c.phone) seenP.add(c.phone); if (c.email) seenE.add(c.email);
    return { ...c, state: 'ok' };
  });
}

// توزيع: allocations = [{agent_id, count}] (أعداد مختلفة) أو agent_ids (بالتساوي بالدور). بيرجّع مصفوفة موظف لكل عنصر (null = من غير توزيع)
function plan(total, b, agentsValid) {
  if (Array.isArray(b.allocations) && b.allocations.length) {
    const out = [];
    for (const a of b.allocations) { const n = Math.max(0, toInt(a.count) || 0); for (let i = 0; i < n; i++) out.push(toInt(a.agent_id)); }
    return out.length > total ? 'over' : [...out, ...Array(total - out.length).fill(null)];
  }
  if (agentsValid && agentsValid.length) return Array.from({ length: total }, (_, i) => agentsValid[i % agentsValid.length]);
  return Array(total).fill(null);
}

async function validAgents(env, ids) {
  const list = [...new Set((Array.isArray(ids) ? ids : []).map(toInt).filter(Boolean))];
  if (!list.length) return [];
  const { results } = await env.DB.prepare(`SELECT id FROM super_admins WHERE id IN (${list.map(() => '?').join(',')}) AND (active = 1 OR active IS NULL)`).bind(...list).all();
  const ok_ = new Set((results || []).map(r => r.id));
  return list.filter(i => ok_.has(i)).length === list.length ? list : null; // null = فيه موظف مش موجود/موقوف
}

// ---------- استيراد ----------
async function importLeads({ request, env, superAdmin }) {
  const b = await safeJson(request);
  if (!b || !Array.isArray(b.rows)) return fail(env, 'بيانات ناقصة', 400);
  if (!b.rows.length) return fail(env, 'الملف فاضي', 400);
  if (b.rows.length > MAX_ROWS) return fail(env, `أقصى عدد ${MAX_ROWS} صف في الملف الواحد. قسّم الملف.`, 400);
  const rows = await classify(env, b.rows);
  const count = (s) => rows.filter(r => r.state === s).length;
  const summary = { total: rows.length, ok: count('ok'), invalid: count('invalid'), duplicate_file: count('duplicate_file'), duplicate_lead: count('duplicate_lead'), already_customer: count('already_customer') };
  const fixed = rows.map((r, i) => ({ from: String(b.rows[i]?.phone ?? '').trim(), to: r.phone })).filter(x => x.to && x.from && x.from.replace(/\D/g, '') !== x.to.replace(/\D/g, '')).slice(0, 6);
  summary.fixed_count = rows.filter((r, i) => r.phone && String(b.rows[i]?.phone ?? '').replace(/\D/g, '') !== r.phone.replace(/\D/g, '')).length;
  const sample = rows.filter(r => r.state !== 'ok').slice(0, 8).map(r => ({ name: r.name, phone: r.phone, email: r.email, state: r.state, reason: r.bad || null }));
  if (b.preview) return ok(env, { preview: true, ...summary, sample, fixed });
  if (!summary.ok) return fail(env, 'مفيش صفوف صالحة للاستيراد', 400);

  let agents = [];
  const allocIds = Array.isArray(b.allocations) ? b.allocations.map(a => a.agent_id) : [];
  const idList = allocIds.length ? allocIds : (Array.isArray(b.agent_ids) ? b.agent_ids : []);
  if (idList.length) {
    agents = await validAgents(env, idList);
    if (!agents) return fail(env, 'فيه موظف مش موجود أو موقوف', 400);
  }
  const good = rows.filter(r => r.state === 'ok');
  const pl = plan(good.length, b, agents);
  if (pl === 'over') return fail(env, `مجموع الأعداد أكبر من عدد العملاء الصالحين (${good.length})`, 400);
  const due = isDate(b.due_at) ? b.due_at : cairoToday();
  const batch = await env.DB.prepare('INSERT INTO sa_lead_batches (filename, total, created_by) VALUES (?, ?, ?)')
    .bind(clip(b.filename, 120), summary.ok, superAdmin.admin_id).run();
  const batchId = batch.meta.last_row_id;
  const per = {};
  const stmts = good.map((r, i) => {
    const agent = pl[i];
    if (agent) per[agent] = (per[agent] || 0) + 1;
    return env.DB.prepare(
      `INSERT INTO sa_leads (batch_id, name, phone, email, company, city, country, source, note, assigned_to, next_followup_at, created_by)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`
    ).bind(batchId, r.name, r.phone, r.email, r.company, r.city, r.country, r.source || clip(b.source, 80), r.note, agent, agent ? due : null, superAdmin.admin_id);
  });
  for (const part of chunks(stmts, 50)) await env.DB.batch(part);
  await audit(env, { action: 'leads_import', entity: 'lead_batch', entity_id: batchId, request, metadata: { by: superAdmin.admin_id, filename: clip(b.filename, 120), ...summary, per } });
  return ok(env, { batch_id: batchId, imported: summary.ok, per, ...summary });
}

async function undoBatch({ env, params, request, superAdmin }) {
  const id = toInt(params[0]);
  const batch = await env.DB.prepare('SELECT id FROM sa_lead_batches WHERE id = ?').bind(id).first();
  if (!batch) return fail(env, 'الدفعة مش موجودة', 404);
  // بنشيل بس اللي ما حدّش اشتغل عليه (من غير أي تواصل)
  const del = await env.DB.prepare(`DELETE FROM sa_leads WHERE batch_id = ? AND contacts_count = 0 AND status = 'new'`).bind(id).run();
  const left = await env.DB.prepare('SELECT COUNT(*) AS c FROM sa_leads WHERE batch_id = ?').bind(id).first();
  if (!left?.c) await env.DB.prepare('DELETE FROM sa_lead_batches WHERE id = ?').bind(id).run();
  await audit(env, { action: 'leads_undo', entity: 'lead_batch', entity_id: id, request, metadata: { by: superAdmin.admin_id, removed: del.meta.changes || 0, kept: left?.c || 0 } });
  return ok(env, { removed: del.meta.changes || 0, kept: left?.c || 0 });
}

async function deleteLeads({ request, env, superAdmin }) {
  const b = await safeJson(request);
  const ids = [...new Set((Array.isArray(b?.lead_ids) ? b.lead_ids : []).map(toInt).filter(Boolean))].slice(0, 2000);
  if (!ids.length) return fail(env, 'اختار عملاء الأول', 400);
  let removed = 0;
  for (const part of chunks(ids, 80)) {
    const ph = part.map(() => '?').join(',');
    await env.DB.prepare(`DELETE FROM sa_lead_activities WHERE lead_id IN (${ph})`).bind(...part).run();
    const r = await env.DB.prepare(`DELETE FROM sa_leads WHERE id IN (${ph})`).bind(...part).run();
    removed += r.meta.changes || 0;
  }
  await audit(env, { action: 'leads_delete', entity: 'lead', entity_id: ids[0], request, metadata: { by: superAdmin.admin_id, removed } });
  return ok(env, { removed });
}

// حذف الدفعة بالكامل (حتى اللي اتشتغل عليه) — للمالك/المسؤول وبعد تأكيد في الواجهة
async function deleteBatch({ env, params, request, superAdmin }) {
  const id = toInt(params[0]);
  const batch = await env.DB.prepare('SELECT id, filename FROM sa_lead_batches WHERE id = ?').bind(id).first();
  if (!batch) return fail(env, 'الدفعة مش موجودة', 404);
  await env.DB.prepare('DELETE FROM sa_lead_activities WHERE lead_id IN (SELECT id FROM sa_leads WHERE batch_id = ?)').bind(id).run();
  const r = await env.DB.prepare('DELETE FROM sa_leads WHERE batch_id = ?').bind(id).run();
  await env.DB.prepare('DELETE FROM sa_lead_batches WHERE id = ?').bind(id).run();
  await audit(env, { action: 'leads_delete', entity: 'lead_batch', entity_id: id, request, metadata: { by: superAdmin.admin_id, removed: r.meta.changes || 0, filename: batch.filename } });
  return ok(env, { removed: r.meta.changes || 0 });
}

async function listBatches({ env, superAdmin }) {
  if (!manager(superAdmin)) return ok(env, []);
  const { results } = await env.DB.prepare(
    `SELECT b.id, b.filename, b.total, b.created_at, COALESCE(sa.full_name, '') AS by_name,
            (SELECT COUNT(*) FROM sa_leads l WHERE l.batch_id = b.id) AS remaining,
            (SELECT COUNT(*) FROM sa_leads l WHERE l.batch_id = b.id AND l.assigned_to IS NULL) AS unassigned,
            (SELECT COUNT(*) FROM sa_leads l WHERE l.batch_id = b.id AND l.status = 'won') AS won
     FROM sa_lead_batches b LEFT JOIN super_admins sa ON sa.id = b.created_by ORDER BY b.id DESC LIMIT 50`
  ).all();
  return ok(env, results || []);
}

// ---------- قايمة ----------
export function leadScope(sa) { return scopeWhere(sa); }
function scopeWhere(sa) {
  return manager(sa) ? { sql: '', binds: [] } : { sql: ' AND l.assigned_to = ?', binds: [sa.admin_id] };
}

async function listLeads({ env, url, superAdmin }) {
  const sc = scopeWhere(superAdmin);
  const where = ['1=1'], binds = [];
  const status = url.searchParams.get('status'), assigned = url.searchParams.get('assigned'), batch = toInt(url.searchParams.get('batch')), due = url.searchParams.get('due');
  const q = (url.searchParams.get('q') || '').trim().slice(0, 60);
  if (status && LEAD_STATUS[status]) { where.push('l.status = ?'); binds.push(status); }
  if (assigned === 'me') { where.push('l.assigned_to = ?'); binds.push(superAdmin.admin_id); }
  else if (assigned === 'none') where.push('l.assigned_to IS NULL');
  else if (toInt(assigned)) { where.push('l.assigned_to = ?'); binds.push(toInt(assigned)); }
  if (batch) { where.push('l.batch_id = ?'); binds.push(batch); }
  if (due === 'today') { where.push(`l.next_followup_at IS NOT NULL AND l.next_followup_at <= ? AND l.status NOT IN ('won','not_interested','wrong_number')`); binds.push(cairoToday()); }
  if (q) {
    const like = `%${q.replace(/[%_]/g, '')}%`;
    where.push('(l.name LIKE ? OR l.phone LIKE ? OR l.email LIKE ? OR l.company LIKE ?)'); binds.push(like, like, like, like);
  }
  const limit = Math.min(100, Math.max(10, toInt(url.searchParams.get('limit')) || 50));
  const offset = Math.max(0, toInt(url.searchParams.get('offset')) || 0);
  const w = where.join(' AND ') + sc.sql, b2 = [...binds, ...sc.binds];
  const [rows, total, counts] = await Promise.all([
    env.DB.prepare(
      `SELECT l.*, a.full_name AS agent_name FROM sa_leads l LEFT JOIN super_admins a ON a.id = l.assigned_to
       WHERE ${w} ORDER BY (l.status = 'new') DESC, COALESCE(l.next_followup_at, '9999') ASC, l.id DESC LIMIT ? OFFSET ?`
    ).bind(...b2, limit, offset).all(),
    env.DB.prepare(`SELECT COUNT(*) AS c FROM sa_leads l WHERE ${w}`).bind(...b2).first(),
    env.DB.prepare(`SELECT l.status, COUNT(*) AS c FROM sa_leads l WHERE 1=1${sc.sql} GROUP BY l.status`).bind(...sc.binds).all(),
  ]);
  const by_status = {};
  for (const r of counts.results || []) by_status[r.status] = r.c;
  return ok(env, { rows: rows.results || [], total: total?.c || 0, by_status, statuses: LEAD_STATUS, outcomes: OUTCOMES, channels: CHANNELS, can_manage: manager(superAdmin), today: cairoToday() });
}

// ---------- توزيع ----------
async function assignLeads({ request, env, superAdmin }) {
  const b = await safeJson(request);
  if (!b) return fail(env, 'JSON غلط', 400);
  let ids = [...new Set((Array.isArray(b.lead_ids) ? b.lead_ids : []).map(toInt).filter(Boolean))];
  if (!ids.length && toInt(b.batch_id)) {
    const { results } = await env.DB.prepare(`SELECT id FROM sa_leads WHERE batch_id = ?${b.only_unassigned ? ' AND assigned_to IS NULL' : ''} ORDER BY id LIMIT 2000`).bind(toInt(b.batch_id)).all();
    ids = (results || []).map(r => r.id);
  }
  if (!ids.length) return fail(env, 'اختار عملاء الأول', 400);
  if (ids.length > 2000) return fail(env, 'أقصى حاجة 2000 عميل في المرة', 400);
  if (b.unassign) {
    for (const part of chunks(ids, 90)) await env.DB.prepare(`UPDATE sa_leads SET assigned_to = NULL, updated_at = datetime('now') WHERE id IN (${part.map(() => '?').join(',')})`).bind(...part).run();
    await audit(env, { action: 'leads_assign', entity: 'super_admin', entity_id: superAdmin.admin_id, request, metadata: { by: superAdmin.admin_id, unassigned: ids.length } });
    return ok(env, { unassigned: ids.length });
  }
  const allocIds = Array.isArray(b.allocations) ? b.allocations.map(a => a.agent_id) : [];
  const agents = await validAgents(env, allocIds.length ? allocIds : b.agent_ids);
  if (!agents || !agents.length) return fail(env, agents === null ? 'فيه موظف مش موجود أو موقوف' : 'اختار موظف واحد على الأقل', 400);
  const pl = plan(ids.length, b, agents);
  if (pl === 'over') return fail(env, `مجموع الأعداد أكبر من عدد العملاء المحددين (${ids.length})`, 400);
  const due = isDate(b.due_at) ? b.due_at : cairoToday();
  const per = {};
  const stmts = ids.map((id, i) => {
    const a = pl[i]; if (a) per[a] = (per[a] || 0) + 1;
    return env.DB.prepare(`UPDATE sa_leads SET assigned_to = ?, next_followup_at = CASE WHEN ? IS NULL THEN next_followup_at ELSE COALESCE(next_followup_at, ?) END, updated_at = datetime('now') WHERE id = ?`).bind(a, a, due, id);
  });
  for (const part of chunks(stmts, 50)) await env.DB.batch(part);
  await audit(env, { action: 'leads_assign', entity: 'super_admin', entity_id: superAdmin.admin_id, request, metadata: { by: superAdmin.admin_id, leads: ids.length, per, due } });
  return ok(env, { assigned: Object.values(per).reduce((x, y) => x + y, 0), per });
}

// ---------- تعديل / نتيجة تواصل ----------
async function ownLead(env, id, sa) {
  const l = await env.DB.prepare('SELECT * FROM sa_leads WHERE id = ?').bind(id).first();
  if (!l) return { err: ['العميل مش موجود', 404] };
  if (l.assigned_to !== sa.admin_id && !manager(sa)) return { err: ['العميل ده مش بتاعك', 403] };
  return { lead: l };
}

async function updateLead({ request, env, params, superAdmin }) {
  const id = toInt(params[0]);
  const b = await safeJson(request);
  if (!id || !b) return fail(env, 'بيانات ناقصة', 400);
  const { lead, err } = await ownLead(env, id, superAdmin);
  if (err) return fail(env, err[0], err[1]);
  const sets = [], binds = [];
  if (b.status !== undefined) { if (!LEAD_STATUS[b.status]) return fail(env, 'حالة غلط', 400); sets.push('status = ?'); binds.push(b.status); }
  if (b.note !== undefined) { sets.push('note = ?'); binds.push(clip(b.note, 500)); }
  if (b.next_followup_at !== undefined) {
    if (b.next_followup_at !== null && !isDate(b.next_followup_at)) return fail(env, 'التاريخ غلط', 400);
    sets.push('next_followup_at = ?'); binds.push(b.next_followup_at);
  }
  for (const k of ['name', 'company', 'city']) if (b[k] !== undefined) { sets.push(`${k} = ?`); binds.push(clip(b[k], 120)); }
  if (b.assigned_to !== undefined) {
    if (!saCan(superAdmin, 'work.assign')) return fail(env, 'نقل العميل لموظف تاني محتاج صلاحية توزيع الشغل', 403);
    if (b.assigned_to === null) { sets.push('assigned_to = NULL'); }
    else {
      const a = await validAgents(env, [b.assigned_to]);
      if (!a) return fail(env, 'الموظف مش موجود أو موقوف', 400);
      sets.push('assigned_to = ?'); binds.push(a[0]);
    }
  }
  if (!sets.length) return fail(env, 'مفيش تغيير', 400);
  await env.DB.prepare(`UPDATE sa_leads SET ${sets.join(', ')}, updated_at = datetime('now') WHERE id = ?`).bind(...binds, id).run();
  return ok(env, { updated: true, id: lead.id });
}

async function logActivity({ request, env, params, superAdmin }) {
  const id = toInt(params[0]);
  const b = await safeJson(request);
  if (!id || !b) return fail(env, 'بيانات ناقصة', 400);
  const { err } = await ownLead(env, id, superAdmin);
  if (err) return fail(env, err[0], err[1]);
  if (!OUTCOMES[b.outcome]) return fail(env, 'اختار نتيجة التواصل', 400);
  const channel = CHANNELS[b.channel] ? b.channel : 'call';
  const next = b.next_followup_at && isDate(b.next_followup_at) ? b.next_followup_at : null;
  const status = OUTCOME_TO_STATUS[b.outcome] || 'contacted';
  const terminal = ['won', 'not_interested', 'wrong_number'].includes(status);
  await env.DB.batch([
    env.DB.prepare('INSERT INTO sa_lead_activities (lead_id, agent_id, channel, outcome, note, next_followup_at) VALUES (?,?,?,?,?,?)')
      .bind(id, superAdmin.admin_id, channel, b.outcome, clip(b.note, 500), next),
    env.DB.prepare(
      `UPDATE sa_leads SET status = ?, last_outcome = ?, last_contact_at = datetime('now'), contacts_count = contacts_count + 1,
         next_followup_at = ?, updated_at = datetime('now') WHERE id = ?`
    ).bind(status, b.outcome, terminal ? null : next, id),
  ]);
  return ok(env, { logged: true, status });
}

async function leadActivities({ env, params, superAdmin }) {
  const id = toInt(params[0]);
  const { err } = await ownLead(env, id, superAdmin);
  if (err) return fail(env, err[0], err[1]);
  const { results } = await env.DB.prepare(
    `SELECT a.id, a.channel, a.outcome, a.note, a.next_followup_at, a.created_at, COALESCE(sa.full_name, '') AS agent_name
     FROM sa_lead_activities a LEFT JOIN super_admins sa ON sa.id = a.agent_id WHERE a.lead_id = ? ORDER BY a.id DESC LIMIT 100`
  ).bind(id).all();
  return ok(env, { activities: results || [], outcomes: OUTCOMES, channels: CHANNELS });
}

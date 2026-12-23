// worker/routes/intake.js
// «البداية في دقيقة»:
//   POST   /api/analyze/intake   صورة صحيفة دعوى أو رول → مسودة (مش بيحفظ حاجة؛ الحفظ من الشاشة بالـ APIs العادية)
//   POST   /api/intake/import    سجلات من إكسل (بعد التعرف على الأعمدة في الشاشة) → موكلين + قضايا + جلسات، مع dry_run
//   GET/POST/DELETE /api/intake/demo  قضية تجريبية تتمسح بزرار
import { ok, fail } from '../lib/response.js';
import { audit } from '../lib/audit.js';
import { safeJson } from '../lib/validation.js';
import { can } from '../lib/permissions.js';
import { requireFeature, checkLimit } from '../middleware/feature-gate.js';
import { requireClientDataAi, routeFor } from '../lib/ai-privacy.js';
import { createMasker } from '../lib/redact.js';
import { aiUserError } from '../lib/ai-errors.js';
import { readUploadedFiles, runJsonPrompt } from './analyze.js';
import { normalizeDraft, DRAFT_SYSTEM } from '../lib/intake-draft.js';
import { parseDateCell, parseTimeCell, cleanPhone, latinDigits, IMPORT_MAX_ROWS } from '../../web/js/import-map.js';
import { officeToday } from '../lib/today.js';

export const routes = [
  { method: 'POST', path: '/api/analyze/intake', handler: readDoc },
  { method: 'POST', path: '/api/intake/import', handler: importRecords },
  { method: 'GET', path: '/api/intake/demo', handler: demoStatus, adminOnly: true },
  { method: 'POST', path: '/api/intake/demo', handler: demoCreate, adminOnly: true },
  { method: 'DELETE', path: '/api/intake/demo', handler: demoRemove, adminOnly: true },
];

const MAX_INTAKE_FILES = 6;
const MAX_INTAKE_BYTES = 20 * 1024 * 1024;
export const IMPORT_CHUNK = 200;

// ---------------- صورة → مسودة ----------------
async function readDoc({ request, env, officeId, access }) {
  if (!can(access, 'cases.create') && !can(access, 'agenda.create')) return fail(env, 'مش عندك صلاحية تضيف قضايا أو جلسات', 403, { code: 'PERMISSION_DENIED' });
  const gate = await requireFeature(env, officeId, 'ai');
  if (gate) return gate;
  const privacy = await requireClientDataAi(env, officeId);
  if (privacy.block) return privacy.block;
  const strict = privacy.mode === 'strict';

  let form;
  try { form = await request.formData(); } catch { return fail(env, 'ارفع الصورة كـ form-data', 400); }
  const files = form.getAll('files').filter(f => f && typeof f.arrayBuffer === 'function');
  if (!files.length) return fail(env, 'ارفع صورة أو PDF', 400);
  if (files.length > MAX_INTAKE_FILES) return fail(env, `الحد الأقصى ${MAX_INTAKE_FILES} صور في المرة`, 400);
  if (files.reduce((n, f) => n + (f.size || 0), 0) > MAX_INTAKE_BYTES) return fail(env, 'الحجم أكبر من 20 ميجا', 400);

  const { text, files: info } = await readUploadedFiles(env, files, { strict });
  if (!text || text.trim().length < 20) {
    const err = info.find(f => f.error)?.error;
    return fail(env, err || 'مقدرناش نقرا كلام من الصورة — صوّرها في نور كويس ومن غير ميل', 422, { files: info });
  }
  let raw;
  try {
    const { result } = await runJsonPrompt(env, DRAFT_SYSTEM, `النص المتقري:\n"""\n${text.slice(0, 14000)}\n"""`, 2500,
      { route: routeFor(privacy.mode), masker: privacy.mode === 'balanced' ? createMasker() : null });
    raw = result;
  } catch (e) {
    console.warn('intake extract failed:', e.message);
    return fail(env, aiUserError(e, 'المساعد مش متاح دلوقتي — جرّب كمان شوية'), 503);
  }
  const draft = normalizeDraft(raw, text);
  return ok(env, { ...draft, text: text.slice(0, 6000), files: info, privacy: privacy.mode });
}

// ---------------- استيراد إكسل ----------------
const norm = s => latinDigits(s || '').toLowerCase().replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/\s+/g, ' ').trim();
const phoneKey = p => String(p || '').replace(/\D/g, '').slice(-9);
const caseKey = (num, court) => `${norm(num)}|${norm(court).replace(/ — الدائر.*$/, '')}`;
const txt = (v, n) => (v == null ? '' : String(v).trim().slice(0, n));

/** سجل واحد من الشاشة → قيم آمنة (السيرفر مبيثقش في تنضيف الشاشة) */
export function cleanRecord(r) {
  const o = r && typeof r === 'object' ? r : {};
  const amt = Number(o.claim_amount);
  return {
    row: Number(o.row) || 0,
    client_name: txt(o.client_name, 200), phone: cleanPhone(o.phone), national_id: txt(o.national_id, 20).replace(/\D/g, ''),
    case_number: txt(o.case_number, 120), court: txt(o.court, 200), degree: txt(o.degree, 60), case_type: txt(o.case_type, 80),
    subject: txt(o.subject, 2000), opponent_name: txt(o.opponent_name, 200), client_role: txt(o.client_role, 50),
    session_date: parseDateCell(o.session_date), session_time: parseTimeCell(o.session_time), session_notes: txt(o.session_notes, 1000),
    claim_amount: amt > 0 && amt < 1e13 ? amt : null,
  };
}

/** الخطة (من غير كتابة): مين موجود ومين جديد — بتتحسب على بيانات المكتب الحالية */
export function planImport(records, { clients, cases, sessions }) {
  const byPhone = new Map(); const byName = new Map();
  for (const c of clients) { if (phoneKey(c.phone).length === 9) byPhone.set(phoneKey(c.phone), c.id); byName.set(norm(c.name), c.id); }
  const caseMap = new Map(); for (const k of cases) if (k.case_number) caseMap.set(caseKey(k.case_number, k.court), k.id);
  const sessSet = new Set(sessions.map(s => `${s.case_id}|${s.session_date}`));
  const newClients = []; const newCases = []; const newSessions = []; const rowsOut = [];
  const stat = { clients_new: 0, clients_existing: 0, cases_new: 0, cases_existing: 0, sessions_new: 0, sessions_skipped: 0 };
  const seenClient = new Map(); const seenCase = new Map(); const seenSess = new Set();
  for (const r of records) {
    let clientRef = null;
    if (r.client_name || r.phone) {
      const pk = phoneKey(r.phone); const nk = norm(r.client_name);
      const existing = (pk.length === 9 && byPhone.get(pk)) || (nk && byName.get(nk));
      if (existing) { clientRef = { id: existing }; stat.clients_existing++; }
      else if (r.client_name) {
        const key = pk.length === 9 ? `p${pk}` : `n${nk}`;
        if (!seenClient.has(key)) { seenClient.set(key, newClients.length); newClients.push({ name: r.client_name, phone: r.phone || null, national_id: r.national_id || null }); stat.clients_new++; }
        clientRef = { tmp: seenClient.get(key) };
      }
    }
    let caseRef = null;
    if (r.case_number || r.court) {
      const key = r.case_number ? caseKey(r.case_number, r.court) : null;
      const existing = key && (caseMap.get(key) || caseMap.get(caseKey(r.case_number, '')));
      if (existing) { caseRef = { id: existing }; stat.cases_existing++; }
      else {
        const k2 = key || `row${r.row}`;
        if (!seenCase.has(k2)) {
          seenCase.set(k2, newCases.length);
          newCases.push({ client: clientRef, case_number: r.case_number || null, court: r.court || null, degree: r.degree || null, case_type: r.case_type || null, subject: r.subject || null, opponent_name: r.opponent_name || null, client_role: r.client_role || null, claim_amount: r.claim_amount });
          stat.cases_new++;
        }
        caseRef = { tmp: seenCase.get(k2) };
      }
    }
    if (r.session_date && caseRef) {
      const sk = `${caseRef.id ? 'c' + caseRef.id : 't' + caseRef.tmp}|${r.session_date}`;
      if (seenSess.has(sk) || (caseRef.id && sessSet.has(`${caseRef.id}|${r.session_date}`))) stat.sessions_skipped++;
      else { seenSess.add(sk); newSessions.push({ case: caseRef, session_date: r.session_date, session_time: r.session_time, notes: r.session_notes || null }); stat.sessions_new++; }
    }
    rowsOut.push(r.row);
  }
  return { newClients, newCases, newSessions, stat };
}

async function chunkedIn(env, sql, ids, extra = []) {
  const out = [];
  for (let i = 0; i < ids.length; i += 90) {
    const part = ids.slice(i, i + 90);
    const { results } = await env.DB.prepare(sql.replace('(?)', `(${part.map(() => '?').join(',')})`)).bind(...extra, ...part).all();
    out.push(...(results || []));
  }
  return out;
}

async function importRecords({ request, env, authUser, officeId, access }) {
  for (const p of ['cases.create', 'clients.create', 'agenda.create']) {
    if (!can(access, p)) return fail(env, 'الاستيراد محتاج صلاحية إضافة قضايا وموكلين وجلسات', 403, { code: 'PERMISSION_DENIED', permission: p });
  }
  if (access.scope === 'assigned') return fail(env, 'الاستيراد لمالك المكتب أو اللي صلاحيته على كل القضايا', 403, { code: 'PERMISSION_DENIED' });
  const b = await safeJson(request);
  if (!b || !Array.isArray(b.records)) return fail(env, 'ابعت records', 400);
  if (b.records.length > IMPORT_CHUNK) return fail(env, `ابعت ${IMPORT_CHUNK} صف بالكتير في المرة`, 400);
  const records = b.records.map(cleanRecord).filter(r => r.client_name || r.case_number || r.court);
  if (!records.length) return fail(env, 'مفيش صفوف فيها بيانات', 400);

  const [{ results: clients }, { results: cases }] = await Promise.all([
    env.DB.prepare('SELECT id, name, phone FROM clients WHERE office_id = ? AND deleted_at IS NULL').bind(officeId).all(),
    env.DB.prepare('SELECT id, case_number, court FROM cases WHERE office_id = ? AND deleted_at IS NULL').bind(officeId).all(),
  ]);
  const caseIdsInFile = new Set();
  // الجلسات الموجودة للقضايا اللي في الملف بس (عشان منكررش جلسة)
  const pre = planImport(records, { clients, cases, sessions: [] });
  pre.newSessions.forEach(s => s.case.id && caseIdsInFile.add(s.case.id));
  const sessions = caseIdsInFile.size
    ? await chunkedIn(env, 'SELECT case_id, session_date FROM sessions WHERE case_id IN (?)', [...caseIdsInFile])
    : [];
  const plan = planImport(records, { clients, cases, sessions });

  // حدود الباقة على الجديد كله مرة واحدة
  if (plan.newClients.length && !(await checkLimit(env, officeId, 'max_clients', clients.length + plan.newClients.length - 1))) {
    return fail(env, `⛔ الباقة مش هتكفي ${plan.newClients.length} موكل جديد (عندك ${clients.length})`, 403, { code: 'LIMIT_REACHED', limit_type: 'max_clients', stat: plan.stat });
  }
  if (plan.newCases.length && !(await checkLimit(env, officeId, 'max_cases', cases.length + plan.newCases.length - 1))) {
    return fail(env, `⛔ الباقة مش هتكفي ${plan.newCases.length} قضية جديدة (عندك ${cases.length})`, 403, { code: 'LIMIT_REACHED', limit_type: 'max_cases', stat: plan.stat });
  }
  if (b.dry_run) return ok(env, { dry_run: true, stat: plan.stat });

  const clientIds = [];
  if (plan.newClients.length) {
    const res = await env.DB.batch(plan.newClients.map(c => env.DB.prepare(
      'INSERT INTO clients (office_id, name, phone, national_id, notes) VALUES (?,?,?,?,?) RETURNING id'
    ).bind(officeId, c.name, c.phone, c.national_id, 'مستورد من إكسل')));
    res.forEach(r => clientIds.push(r.results[0].id));
  }
  const refId = (ref, list) => (!ref ? null : ref.id || list[ref.tmp] || null);
  const caseIds = [];
  if (plan.newCases.length) {
    const res = await env.DB.batch(plan.newCases.map(c => env.DB.prepare(
      `INSERT INTO cases (office_id, client_id, case_number, court, degree, case_type, opponent_name, client_role, subject, claim_amount)
       VALUES (?,?,?,?,?,?,?,?,?,?) RETURNING id`
    ).bind(officeId, refId(c.client, clientIds), c.case_number, c.court, c.degree, c.case_type, c.opponent_name, c.client_role, c.subject, c.claim_amount)));
    res.forEach(r => caseIds.push(r.results[0].id));
    await env.DB.batch(caseIds.map(id => env.DB.prepare('INSERT OR IGNORE INTO case_members (office_id, case_id, user_id) VALUES (?,?,?)').bind(officeId, id, authUser.user_id)));
  }
  if (plan.newSessions.length) {
    await env.DB.batch(plan.newSessions.map(s => env.DB.prepare(
      'INSERT INTO sessions (case_id, session_date, notes, session_time) VALUES (?,?,?,?)'
    ).bind(refId(s.case, caseIds), s.session_date, s.notes, s.session_time)));
  }
  await audit(env, { office_id: officeId, user_id: authUser.user_id, action: 'import', entity: 'cases', entity_id: null, metadata: plan.stat, request });
  return ok(env, { stat: plan.stat });
}

// ---------------- القضية التجريبية ----------------
const DEMO = {
  client: 'أحمد محمود — موكل تجريبي',
  case_number: '1234 لسنة 2026',
  court: 'محكمة شمال القاهرة الابتدائية — الدائرة 5 مدني',
  subject: 'دعوى تعويض عن أضرار مادية وأدبية نتيجة الإخلال بعقد توريد (بيانات تجريبية — امسحها لما تخلص)',
};
const addDaysIso = (iso, n) => { const d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

async function demoItems(env, officeId) {
  const { results } = await env.DB.prepare('SELECT entity, entity_id FROM demo_items WHERE office_id = ?').bind(officeId).all();
  return results || [];
}

async function demoStatus({ env, officeId }) {
  const items = await demoItems(env, officeId);
  const kase = items.find(i => i.entity === 'case');
  return ok(env, { active: !!kase, case_id: kase?.entity_id || null });
}

async function demoCreate({ request, env, authUser, officeId }) {
  const items = await demoItems(env, officeId);
  const had = items.find(i => i.entity === 'case');
  if (had) return ok(env, { case_id: had.entity_id, existed: true });
  const today = await officeToday(env, officeId);
  const client = await env.DB.prepare('INSERT INTO clients (office_id, name, phone, notes) VALUES (?,?,?,?) RETURNING id')
    .bind(officeId, DEMO.client, null, 'موكل تجريبي — بيتمسح بزرار «امسح التجربة»').first();
  const kase = await env.DB.prepare(
    `INSERT INTO cases (office_id, client_id, case_number, court, degree, case_type, opponent_name, client_role, subject, claim_amount)
     VALUES (?,?,?,?,?,?,?,?,?,?) RETURNING id`
  ).bind(officeId, client.id, DEMO.case_number, DEMO.court, 'ابتدائي', 'تعويضات', 'شركة النور للتوريدات (خصم تجريبي)', 'مدعي', DEMO.subject, 250000).first();
  const s1 = await env.DB.prepare('INSERT INTO sessions (case_id, session_date, notes, session_time) VALUES (?,?,?,?) RETURNING id')
    .bind(kase.id, addDaysIso(today, -14), 'تأجيل لتقديم المستندات (تجريبي)', '09:00').first();
  const s2 = await env.DB.prepare('INSERT INTO sessions (case_id, session_date, notes, session_time) VALUES (?,?,?,?) RETURNING id')
    .bind(kase.id, addDaysIso(today, 5), 'للمذكرات (تجريبي)', '10:00').first();
  await env.DB.batch([
    env.DB.prepare('INSERT OR IGNORE INTO case_members (office_id, case_id, user_id) VALUES (?,?,?)').bind(officeId, kase.id, authUser.user_id),
    ...[['client', client.id], ['case', kase.id], ['session', s1.id], ['session', s2.id]].map(([e, id]) =>
      env.DB.prepare('INSERT INTO demo_items (office_id, entity, entity_id) VALUES (?,?,?)').bind(officeId, e, id)),
  ]);
  await audit(env, { office_id: officeId, user_id: authUser.user_id, action: 'create', entity: 'demo', entity_id: kase.id, request });
  return ok(env, { case_id: kase.id }, 201);
}

async function demoRemove({ request, env, authUser, officeId }) {
  const items = await demoItems(env, officeId);
  if (!items.length) return ok(env, { removed: 0 });
  const ids = e => items.filter(i => i.entity === e).map(i => i.entity_id);
  const caseIds = ids('case'); const clientIds = ids('client');
  const stmts = [];
  // جلسات القضية التجريبية كلها (حتى اللي المستخدم ضافها وهو بيجرّب)، والقضية والموكل بيتمسحوا مسح ناعم
  for (const id of caseIds) {
    stmts.push(env.DB.prepare('DELETE FROM sessions WHERE case_id = ? AND case_id IN (SELECT id FROM cases WHERE office_id = ?)').bind(id, officeId));
    stmts.push(env.DB.prepare("UPDATE cases SET deleted_at = datetime('now') WHERE id = ? AND office_id = ?").bind(id, officeId));
  }
  for (const id of clientIds) {
    // الموكل التجريبي ما يتمسحش لو المستخدم ربطه بقضية حقيقية
    stmts.push(env.DB.prepare(`UPDATE clients SET deleted_at = datetime('now') WHERE id = ? AND office_id = ?
      AND NOT EXISTS (SELECT 1 FROM cases WHERE client_id = ? AND office_id = ? AND deleted_at IS NULL AND id NOT IN (${caseIds.map(() => '?').join(',') || 'NULL'}))`)
      .bind(id, officeId, id, officeId, ...caseIds));
  }
  stmts.push(env.DB.prepare('DELETE FROM demo_items WHERE office_id = ?').bind(officeId));
  await env.DB.batch(stmts);
  await audit(env, { office_id: officeId, user_id: authUser.user_id, action: 'delete', entity: 'demo', entity_id: caseIds[0] || null, request });
  return ok(env, { removed: items.length });
}

export { IMPORT_MAX_ROWS };

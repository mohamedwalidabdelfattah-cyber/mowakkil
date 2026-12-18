// worker/routes/integrations.js
// «الربط مع Target / أنظمة تانية» في الإعدادات — من غير برمجة:
//   1) رابط تصدير سري (CSV/JSON) لقايمة الموكلين: Target بيسحب منه كل نص ساعة
//   2) مفتاح Target (tgt_...): كل موكل جديد بيتبعت لـ Target لوحده
//   3) رابط استقبال (webhook): لما صفقة تتقفل في Target (lead.won) الموكل بيتعمل هنا لوحده
import { ok, fail, json } from '../lib/response.js';
import { safeJson } from '../lib/validation.js';
import { audit } from '../lib/audit.js';
import { timingSafeEqual } from '../lib/crypto.js';
import { checkRateLimit } from '../lib/rate-limit.js';
import { normalizeStoredPhone } from '../lib/phone.js';
import { createNotification } from './notifications.js';
import { requireLimit } from '../middleware/feature-gate.js';
import {
  encryptSecret, decryptSecret, randomToken, loadIntegration, targetFetch, targetBase,
  pushClientToTarget, DEFAULT_TARGET_BASE,
} from '../services/target-sync.js';

export const routes = [
  { method: 'GET',    path: '/api/integrations',                   handler: status },
  { method: 'POST',   path: '/api/integrations/export',            handler: setExport },
  { method: 'POST',   path: '/api/integrations/target',            handler: setTarget },
  { method: 'POST',   path: '/api/integrations/target/test',       handler: testTarget },
  { method: 'DELETE', path: '/api/integrations/target',            handler: removeTarget },
  { method: 'POST',   path: '/api/integrations/target/push-all',   handler: pushAll },
  { method: 'POST',   path: '/api/integrations/webhook',           handler: setWebhook },
];

export const publicRoutes = [
  { method: 'GET',  path: /^\/api\/public\/clients-export\/([A-Za-z0-9_-]{20,80})\.(csv|json)$/, handler: exportClients },
  { method: 'POST', path: /^\/api\/public\/target-webhook\/([A-Za-z0-9_-]{20,80})$/,            handler: targetWebhook },
];

const EVENTS = ['lead.won', 'lead.created'];
const MISSING_TABLE = 'الربط محتاج تحديث قاعدة البيانات (migration 060) — كلّم الدعم الفني';

async function ensureRow(env, officeId) {
  await env.DB.prepare(`INSERT OR IGNORE INTO office_integrations (office_id) VALUES (?)`).bind(officeId).run();
}

function view(row, origin, env) {
  const r = row || {};
  const exportBase = r.export_token ? `${origin}/api/public/clients-export/${r.export_token}` : null;
  return {
    export: {
      enabled: !!r.export_enabled && !!r.export_token,
      csv_url: r.export_enabled && exportBase ? exportBase + '.csv' : null,
      json_url: r.export_enabled && exportBase ? exportBase + '.json' : null,
      last_pulled_at: r.export_last_at || null,
    },
    target: {
      connected: !!r.target_key_enc,
      key_last4: r.target_key_last4 || null,
      org_name: r.target_org_name || null,
      push_clients: !!r.push_clients,
      last_push_at: r.last_push_at || null,
      last_push_error: r.last_push_error || null,
      api_base: targetBase(env),
      is_default_base: targetBase(env) === DEFAULT_TARGET_BASE,
    },
    webhook: {
      enabled: !!r.webhook_enabled && !!r.webhook_secret_enc,
      url: r.webhook_token ? `${origin}/api/public/target-webhook/${r.webhook_token}` : null,
      has_secret: !!r.webhook_secret_enc,
      events: String(r.webhook_events || 'lead.won').split(',').filter(e => EVENTS.includes(e)),
      last_received_at: r.last_webhook_at || null,
      last_error: r.last_webhook_error || null,
    },
  };
}

async function status({ env, officeId, url }) {
  try {
    const row = await env.DB.prepare(`SELECT * FROM office_integrations WHERE office_id = ?`).bind(officeId).first();
    return ok(env, view(row, url.origin, env));
  } catch { return fail(env, MISSING_TABLE, 500); }
}

const reload = async (env, officeId, url) =>
  ok(env, view(await loadIntegration(env, officeId), url.origin, env));

// ---------------- 1) رابط التصدير ----------------
async function setExport({ request, env, officeId, authUser, url }) {
  const b = await safeJson(request) || {};
  if (!['enable', 'disable', 'rotate'].includes(b.action)) return fail(env, 'إجراء غير معروف', 400);
  try { await ensureRow(env, officeId); } catch { return fail(env, MISSING_TABLE, 500); }
  const row = await loadIntegration(env, officeId);
  if (b.action === 'disable') {
    await env.DB.prepare(`UPDATE office_integrations SET export_enabled = 0, updated_at = datetime('now') WHERE office_id = ?`).bind(officeId).run();
  } else {
    // «رابط جديد»: القديم بيبطل يشتغل فوراً
    const token = (b.action === 'rotate' || !row?.export_token) ? randomToken(24) : row.export_token;
    await env.DB.prepare(
      `UPDATE office_integrations SET export_enabled = 1, export_token = ?, updated_at = datetime('now') WHERE office_id = ?`
    ).bind(token, officeId).run();
  }
  await audit(env, { office_id: officeId, user_id: authUser.user_id, action: 'integration_export_' + b.action, entity: 'integration', entity_id: officeId, request });
  return reload(env, officeId, url);
}

function csvCell(v) {
  let s = v == null ? '' : String(v);
  if (/^[=@\t\r]/.test(s)) s = "'" + s; // منع الصيغ لما الملف يتفتح في إكسل (الـ + و - مسموحين عشان الأرقام الدولية)
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

const EXPORT_MAX = 10000;

async function exportClients({ env, params, url }) {
  const [token, format] = params;
  let row;
  try {
    row = await env.DB.prepare(
      `SELECT office_id, export_enabled, export_last_at FROM office_integrations WHERE export_token = ?`
    ).bind(token).first();
  } catch { row = null; }
  if (!row || !row.export_enabled) return json({ error: 'الرابط ده مش شغال — اطلب رابط جديد من صاحب المكتب' }, 404);

  // Target بيسحب كل نص ساعة؛ 30 مرة في الساعة كفاية جداً
  if (!(await checkRateLimit(env, 'cexp:' + row.office_id, 30, 3600))) {
    return json({ error: 'طلبات كتير — جرّب بعد شوية' }, 429);
  }

  // استعلام واحد على فهرس office_id — عدد الصفوف = عدد موكلين المكتب
  const { results } = await env.DB.prepare(
    `SELECT id, name, phone, email, address, notes, created_at FROM clients
     WHERE office_id = ? AND deleted_at IS NULL ORDER BY id LIMIT ?`
  ).bind(row.office_id, EXPORT_MAX).all();
  const clients = (results || []).map(c => ({
    id: c.id, external_id: 'mowakkil-' + c.id, name: c.name, phone: c.phone || '', email: c.email || '',
    address: c.address || '', notes: c.notes || '', created_at: c.created_at,
  }));

  // آخر سحب (مرة كل 25 دقيقة بالكتير عشان ما نكتبش في القاعدة مع كل طلب)
  await env.DB.prepare(
    `UPDATE office_integrations SET export_last_at = datetime('now')
     WHERE office_id = ? AND (export_last_at IS NULL OR export_last_at < datetime('now', '-25 minutes'))`
  ).bind(row.office_id).run().catch(() => {});

  const headers = { 'cache-control': 'no-store', 'x-robots-tag': 'noindex', 'access-control-allow-origin': '*' };
  if (format === 'json') {
    return new Response(JSON.stringify({ clients, count: clients.length, generated_at: new Date().toISOString() }), {
      headers: { ...headers, 'content-type': 'application/json; charset=utf-8' },
    });
  }
  const cols = ['id', 'external_id', 'name', 'phone', 'email', 'address', 'notes', 'created_at'];
  const lines = [cols.join(','), ...clients.map(c => cols.map(k => csvCell(c[k])).join(','))];
  return new Response('﻿' + lines.join('\r\n') + '\r\n', {
    headers: { ...headers, 'content-type': 'text/csv; charset=utf-8', 'content-disposition': 'inline; filename="mowakkil-clients.csv"' },
  });
}

// ---------------- 2) مفتاح Target ----------------
const KEY_RE = /^tgt_[A-Za-z0-9_-]{8,200}$/;

async function setTarget({ request, env, officeId, authUser, url }) {
  const b = await safeJson(request) || {};
  try { await ensureRow(env, officeId); } catch { return fail(env, MISSING_TABLE, 500); }

  if (b.api_key != null) {
    const key = String(b.api_key).trim();
    if (!KEY_RE.test(key)) return fail(env, 'ده مش شكل مفتاح Target — المفتاح بيبدأ بـ tgt_', 400);
    const me = await targetFetch(env, key, '/me');
    if (!me.ok) return fail(env, me.error, 400, { code: 'TARGET_REJECTED', target_status: me.status });
    if (me.data?.integration?.scope === 'read') {
      return fail(env, 'المفتاح ده «قراية بس» — اعمل مفتاح «قراية وكتابة» في Target عشان الموكلين يتبعتوا', 400, { code: 'TARGET_READ_ONLY' });
    }
    const orgName = me.data?.org?.name || me.data?.org_name || me.data?.name || null;
    await env.DB.prepare(
      `UPDATE office_integrations SET target_key_enc = ?, target_key_last4 = ?, target_org_name = ?,
         push_clients = 1, last_push_error = NULL, updated_at = datetime('now') WHERE office_id = ?`
    ).bind(await encryptSecret(env, key), key.slice(-4), orgName ? String(orgName).slice(0, 120) : null, officeId).run();
    await audit(env, { office_id: officeId, user_id: authUser.user_id, action: 'integration_target_connect', entity: 'integration', entity_id: officeId, request });
  }
  if (typeof b.push_clients === 'boolean') {
    await env.DB.prepare(`UPDATE office_integrations SET push_clients = ?, updated_at = datetime('now') WHERE office_id = ?`)
      .bind(b.push_clients ? 1 : 0, officeId).run();
  }
  return reload(env, officeId, url);
}

async function testTarget({ env, officeId }) {
  const row = await loadIntegration(env, officeId);
  if (!row?.target_key_enc) return fail(env, 'حط مفتاح Target الأول', 400);
  const key = await decryptSecret(env, row.target_key_enc);
  if (!key) return fail(env, 'المفتاح المحفوظ مش بيتفك — حطه تاني', 400);
  const me = await targetFetch(env, key, '/me');
  if (!me.ok) return fail(env, me.error, 400, { code: 'TARGET_REJECTED', target_status: me.status });
  const orgName = me.data?.org?.name || me.data?.org_name || null;
  if (orgName) await env.DB.prepare(`UPDATE office_integrations SET target_org_name = ? WHERE office_id = ?`).bind(String(orgName).slice(0, 120), officeId).run();
  return ok(env, { ok: true, org_name: orgName, key_name: me.data?.integration?.name || null, scope: me.data?.integration?.scope || null });
}

async function removeTarget({ request, env, officeId, authUser, url }) {
  try {
    await env.DB.prepare(
      `UPDATE office_integrations SET target_key_enc = NULL, target_key_last4 = NULL, target_org_name = NULL,
         push_clients = 0, last_push_error = NULL, updated_at = datetime('now') WHERE office_id = ?`
    ).bind(officeId).run();
  } catch { return fail(env, MISSING_TABLE, 500); }
  await audit(env, { office_id: officeId, user_id: authUser.user_id, action: 'integration_target_disconnect', entity: 'integration', entity_id: officeId, request });
  return reload(env, officeId, url);
}

// بعت الموكلين الموجودين لـ Target على دفعات (الشاشة بتنادي لحد ما done) — 20 موكل في الطلب
const PUSH_BATCH = 20;
async function pushAll({ request, env, officeId }) {
  const b = await safeJson(request) || {};
  const after = Math.max(0, parseInt(b.after_id, 10) || 0);
  const integ = await loadIntegration(env, officeId);
  if (!integ?.target_key_enc) return fail(env, 'حط مفتاح Target الأول', 400);
  const { results } = await env.DB.prepare(
    `SELECT id, name, phone, email, address, notes FROM clients
     WHERE office_id = ? AND deleted_at IS NULL AND id > ? ORDER BY id LIMIT ?`
  ).bind(officeId, after, PUSH_BATCH).all();
  let pushed = 0, failed = 0, lastError = null, lastId = after, keyProblem = false;
  for (const c of results || []) {
    const r = await pushClientToTarget(env, officeId, c, { ...integ, push_clients: 1 });
    if (r.ok) pushed++;
    else {
      failed++; lastError = r.error;
      if ([401, 402, 403].includes(r.status)) { keyProblem = true; break; } // المفتاح نفسه فيه مشكلة — مفيش فايدة نكمّل
    }
    lastId = c.id;
  }
  const done = keyProblem || (results || []).length < PUSH_BATCH;
  await env.DB.prepare(`UPDATE office_integrations SET last_push_at = datetime('now'), last_push_error = ? WHERE office_id = ?`)
    .bind(lastError ? String(lastError).slice(0, 300) : null, officeId).run();
  return ok(env, { pushed, failed, error: lastError, next_after_id: lastId, done });
}

// ---------------- 3) الاستقبال من Target ----------------
async function setWebhook({ request, env, officeId, authUser, url }) {
  const b = await safeJson(request) || {};
  try { await ensureRow(env, officeId); } catch { return fail(env, MISSING_TABLE, 500); }
  const row = await loadIntegration(env, officeId);

  if (!row.webhook_token || b.rotate_url === true) {
    await env.DB.prepare(`UPDATE office_integrations SET webhook_token = ? WHERE office_id = ?`).bind(randomToken(24), officeId).run();
  }
  if (b.secret != null) {
    const s = String(b.secret).trim();
    if (s.length < 16 || s.length > 300 || /\s/.test(s)) return fail(env, 'مفتاح التوقيع مش صح — انسخه كامل من Target (بيبدأ غالباً بـ whsec_)', 400);
    await env.DB.prepare(`UPDATE office_integrations SET webhook_secret_enc = ?, webhook_enabled = 1, last_webhook_error = NULL WHERE office_id = ?`)
      .bind(await encryptSecret(env, s), officeId).run();
  }
  if (typeof b.enabled === 'boolean') {
    await env.DB.prepare(`UPDATE office_integrations SET webhook_enabled = ? WHERE office_id = ?`).bind(b.enabled ? 1 : 0, officeId).run();
  }
  if (Array.isArray(b.events)) {
    const ev = b.events.filter(e => EVENTS.includes(e));
    if (!ev.length) return fail(env, 'اختار حدث واحد على الأقل', 400);
    await env.DB.prepare(`UPDATE office_integrations SET webhook_events = ? WHERE office_id = ?`).bind(ev.join(','), officeId).run();
  }
  await env.DB.prepare(`UPDATE office_integrations SET updated_at = datetime('now') WHERE office_id = ?`).bind(officeId).run();
  await audit(env, { office_id: officeId, user_id: authUser.user_id, action: 'integration_webhook_update', entity: 'integration', entity_id: officeId, request });
  return reload(env, officeId, url);
}

async function hmacHex(secret, body) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(body));
  return [...new Uint8Array(sig)].map(x => x.toString(16).padStart(2, '0')).join('');
}

const noteWebhookError = (env, officeId, msg) =>
  env.DB.prepare(`UPDATE office_integrations SET last_webhook_error = ?, last_webhook_at = datetime('now') WHERE office_id = ?`)
    .bind(msg, officeId).run().catch(() => {});

async function targetWebhook({ request, env, params }) {
  const token = params[0];
  let row;
  try {
    row = await env.DB.prepare(
      `SELECT office_id, webhook_secret_enc, webhook_enabled, webhook_events FROM office_integrations WHERE webhook_token = ?`
    ).bind(token).first();
  } catch { row = null; }
  if (!row || !row.webhook_enabled || !row.webhook_secret_enc) return json({ error: 'not found' }, 404);
  const officeId = row.office_id;

  const raw = await request.text();
  if (raw.length > 65536) return json({ error: 'too large' }, 413);

  const secret = await decryptSecret(env, row.webhook_secret_enc);
  const given = String(request.headers.get('x-target-signature') || '').trim().toLowerCase();
  const expected = secret ? 'sha256=' + await hmacHex(secret, raw) : '';
  if (!secret || !timingSafeEqual(given, expected)) {
    await noteWebhookError(env, officeId, 'وصل طلب توقيعه غلط — اتأكد إن مفتاح التوقيع هنا هو نفسه اللي في Target');
    return json({ error: 'bad signature' }, 401);
  }

  let body;
  try { body = JSON.parse(raw); } catch { return json({ error: 'bad json' }, 400); }
  const event = String(request.headers.get('x-target-event') || body.event || '');
  const deliveryId = String(request.headers.get('x-target-delivery') || body.id || '').slice(0, 100);
  if (!deliveryId) return json({ error: 'missing delivery id' }, 400);

  const wanted = String(row.webhook_events || 'lead.won').split(',');
  if (!wanted.includes(event)) return json({ ok: true, ignored: event });

  // نفس الإشعار وصل قبل كده؟ (Target بيعيد المحاولة لو ما ردّيناش)
  const ins = await env.DB.prepare(
    `INSERT OR IGNORE INTO integration_deliveries (delivery_id, office_id, event) VALUES (?, ?, ?)`
  ).bind(officeId + ':' + deliveryId, officeId, event).run();
  if (!ins.meta?.changes) return json({ ok: true, duplicate: true });

  const lead = body.lead || {};
  const name = String(lead.name || '').trim().slice(0, 200);
  if (!name) return json({ ok: true, ignored: 'no name' });

  const settings = await env.DB.prepare(`SELECT country FROM office_settings WHERE office_id = ?`).bind(officeId).first().catch(() => null);
  const phone = normalizeStoredPhone(lead.phone || lead.phone_e164 || '', settings?.country || 'EG');
  const email = lead.email ? String(lead.email).trim().slice(0, 200) : null;

  const finish = async (clientId, created, error = null) => {
    await env.DB.batch([
      env.DB.prepare(`UPDATE integration_deliveries SET client_id = ? WHERE delivery_id = ?`).bind(clientId, officeId + ':' + deliveryId),
      env.DB.prepare(`UPDATE office_integrations SET last_webhook_at = datetime('now'), last_webhook_error = ? WHERE office_id = ?`).bind(error, officeId),
    ]);
    return json({ ok: !error, client_id: clientId, created, ...(error ? { error } : {}) });
  };

  // موكل بنفس الموبايل موجود؟ → مش هنكرره (نفس منطق شاشة الموكلين)
  const digits = String(phone || '').replace(/\D/g, '');
  if (digits.length >= 8) {
    const dup = await env.DB.prepare(
      `SELECT id FROM clients WHERE office_id = ? AND deleted_at IS NULL
         AND REPLACE(REPLACE(REPLACE(REPLACE(phone, ' ', ''), '-', ''), '+', ''), '(', '') LIKE ?`
    ).bind(officeId, '%' + digits.slice(-9)).first();
    if (dup) return finish(dup.id, false);
  }

  const cnt = await env.DB.prepare(`SELECT COUNT(*) AS c FROM clients WHERE office_id = ? AND deleted_at IS NULL`).bind(officeId).first();
  if (await requireLimit(env, officeId, 'max_clients', cnt?.c || 0)) {
    return finish(null, false, `«${name}» ما اتضافش — وصلت للحد الأقصى للموكلين في باقتك`);
  }

  const bits = [`جه من Target${body.org?.name ? ' (' + body.org.name + ')' : ''}`];
  if (lead.stage?.name) bits.push('المرحلة: ' + lead.stage.name);
  if (lead.company) bits.push('الشركة: ' + lead.company);
  if (lead.value) bits.push('قيمة الصفقة: ' + lead.value + (lead.currency ? ' ' + lead.currency : ''));
  if (lead.owner?.name) bits.push('المسؤول في Target: ' + lead.owner.name);
  const notes = bits.join(' · ').slice(0, 2000);

  const r = await env.DB.prepare(
    `INSERT INTO clients (office_id, name, phone, email, address, notes) VALUES (?,?,?,?,?,?)`
  ).bind(officeId, name, phone || null, email, lead.city ? String(lead.city).slice(0, 300) : null, notes).run();
  const clientId = r.meta.last_row_id;

  await audit(env, { office_id: officeId, user_id: null, action: 'create', entity: 'client', entity_id: clientId, request, metadata: { source: 'target', event, target_lead_id: lead.id ?? null } });
  await createNotification(env, {
    officeId, userId: null, type: 'client_created',
    title: event === 'lead.won' ? '🤝 صفقة اتقفلت في Target — موكل جديد' : '👤 موكل جديد من Target',
    body: `«${name}»${phone ? ' · ' + phone : ''}`,
    link: `#client-${clientId}`, icon: '👤', priority: 'normal',
    referenceType: 'client', referenceId: clientId,
  });
  return finish(clientId, true);
}

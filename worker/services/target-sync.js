// worker/services/target-sync.js
// الربط مع Target (CRM المبيعات): تشفير المفاتيح، بعت الموكلين لـ Target، وقراية إعدادات الربط.
// Target API: POST {base}/leads ، GET {base}/me — بالمفتاح tgt_... في Authorization: Bearer
import { b64url, b64urlToBuf, strToBuf, bufToStr } from '../lib/crypto.js';

export const DEFAULT_TARGET_BASE = 'https://targetcrm.pages.dev/api/v1';
export const targetBase = env => String(env.TARGET_API_BASE || DEFAULT_TARGET_BASE).replace(/\/+$/, '');

// ---------------- تشفير المفاتيح المحفوظة (AES-GCM) ----------------
// المفتاح من INTEGRATIONS_KEY لو موجود، وإلا من JWT_SECRET (لو اتغيّر، المكتب يحط المفاتيح تاني بس)
let keyCache = null;
async function aesKey(env) {
  const secret = env.INTEGRATIONS_KEY || env.JWT_SECRET;
  if (!secret) throw new Error('no encryption secret');
  if (keyCache && keyCache.secret === secret) return keyCache.key;
  const raw = await crypto.subtle.digest('SHA-256', strToBuf('mowakkil-integrations:v1:' + secret));
  const key = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
  keyCache = { secret, key };
  return key;
}

export async function encryptSecret(env, plain) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await aesKey(env), strToBuf(plain));
  return 'v1.' + b64url(iv) + '.' + b64url(ct);
}

export async function decryptSecret(env, enc) {
  if (!enc) return null;
  const [v, iv, ct] = String(enc).split('.');
  if (v !== 'v1' || !iv || !ct) return null;
  try {
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64urlToBuf(iv) }, await aesKey(env), b64urlToBuf(ct));
    return bufToStr(pt);
  } catch { return null; }
}

export const randomToken = (bytes = 24) => b64url(crypto.getRandomValues(new Uint8Array(bytes)));

export async function loadIntegration(env, officeId) {
  try {
    return await env.DB.prepare(`SELECT * FROM office_integrations WHERE office_id = ?`).bind(officeId).first();
  } catch { return null; } // الجدول لسه ما اتعملش (migration 060)
}

// ---------------- كلام Target ----------------
const ERRORS = {
  401: 'مفتاح Target غلط أو اتوقف — اعمل مفتاح جديد من Target وحطه هنا',
  402: 'باقة Target مش فيها الربط مع الأنظمة التانية',
  403: 'المفتاح ده «قراية بس» أو اشتراك Target متوقف — اعمل مفتاح «قراية وكتابة»',
  404: 'رابط Target مش صح',
  429: 'Target طالب نهدّى شوية — هنحاول تاني بعدين',
};

export async function targetFetch(env, apiKey, path, init = {}) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 8000);
  try {
    const res = await fetch(targetBase(env) + path, {
      ...init,
      signal: ctrl.signal,
      headers: {
        authorization: 'Bearer ' + apiKey,
        'content-type': 'application/json',
        'user-agent': 'Mowakkil-Integration/1',
        ...(init.headers || {}),
      },
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok) return { ok: true, status: res.status, data };
    return { ok: false, status: res.status, data, error: data?.error || ERRORS[res.status] || `Target رد بخطأ ${res.status}` };
  } catch (e) {
    return { ok: false, status: 0, error: e.name === 'AbortError' ? 'Target ما ردّش في 8 ثواني' : 'مش قادرين نوصل لـ Target دلوقتي' };
  } finally { clearTimeout(t); }
}

export function leadFromClient(c) {
  return {
    name: String(c.name || '').slice(0, 200),
    phone: c.phone || null,
    email: c.email || null,
    city: c.address ? String(c.address).slice(0, 120) : null,
    notes: c.notes ? String(c.notes).slice(0, 2000) : null,
    external_id: 'mowakkil-' + c.id,
    upsert: true,
  };
}

/** يبعت موكل واحد لـ Target (لو الربط مفعّل). بيرجع {ok, error?, skipped?} */
export async function pushClientToTarget(env, officeId, client, integ = null) {
  integ = integ || await loadIntegration(env, officeId);
  if (!integ?.push_clients || !integ.target_key_enc) return { ok: true, skipped: true };
  const key = await decryptSecret(env, integ.target_key_enc);
  if (!key) return { ok: false, error: 'المفتاح المحفوظ مش بيتفك — حطه تاني' };
  const r = await targetFetch(env, key, '/leads', { method: 'POST', body: JSON.stringify(leadFromClient(client)) });
  return r.ok ? { ok: true, lead_id: r.data?.id } : { ok: false, error: r.error, status: r.status };
}

/** بعد إضافة موكل من الشاشة: يبعته لـ Target ويسجل النتيجة (بيشتغل بعد ما الرد يرجع للمستخدم) */
export async function pushNewClient(env, officeId, clientId) {
  const integ = await loadIntegration(env, officeId);
  if (!integ?.push_clients || !integ.target_key_enc) return;
  const c = await env.DB.prepare(
    `SELECT id, name, phone, email, address, notes FROM clients WHERE id = ? AND office_id = ?`
  ).bind(clientId, officeId).first();
  if (!c) return;
  const r = await pushClientToTarget(env, officeId, c, integ);
  await env.DB.prepare(
    `UPDATE office_integrations SET last_push_at = datetime('now'), last_push_error = ? WHERE office_id = ?`
  ).bind(r.ok ? null : String(r.error).slice(0, 300), officeId).run();
}

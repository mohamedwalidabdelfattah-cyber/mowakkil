// worker/routes/sa-2fa.js — التحقق بخطوتين للوحة الإدارة (اختياري لكل عضو في الفريق، مقفول افتراضياً).
// نفس فكرة التحقق بخطوتين للمكاتب: كود 6 أرقام من تطبيق المصادقة + 10 أكواد استرجاع.
// الاسترجاع لو كل حاجة ضاعت: مالك تاني في اللوحة، أو من Cloudflare (docs/SA-RECOVERY.md).
import { ok, fail } from '../lib/response.js';
import { signJWT, verifyJWT } from '../lib/jwt.js';
import { verifyPassword } from '../lib/crypto.js';
import { checkRateLimit } from '../lib/rate-limit.js';
import { audit } from '../lib/audit.js';
import { safeJson, isStr } from '../lib/validation.js';
import { passwordVersion } from '../lib/auth.js';
import { newSecret, verifyTotp, otpauthUri, sealSecret, openSecret, newRecoveryCodes, hashRecovery } from '../lib/totp.js';

const TICKET_SALT = '|sa-2fa-ticket'; // سر مختلف: التذكرة عمرها ما تنفع كتوكن

/** بيتنادى من دخول اللوحة بعد ما الباسورد يتأكد. null = مش مفعّل (دخول عادي) */
export async function saSecondStepTicket(env, sa) {
  if (!sa?.totp_enabled_at || !sa?.totp_secret) return null;
  return signJWT({ t: 'sa2fa', admin_id: sa.id, pv: passwordVersion(sa.salt), until: Date.now() + 5 * 60000 }, env.JWT_SECRET + TICKET_SALT);
}

/** POST /api/superadmin/login/2fa { ticket, code } → { admin } أو خطأ */
export async function checkSaSecondStep(request, env) {
  const ip = request.headers.get('cf-connecting-ip') || 'unknown';
  if (!(await checkRateLimit(env, `sa_2fa:${ip}`, 10, 300))) return { error: fail(env, 'محاولات كتير — حاول تاني بعد 5 دقايق', 429) };
  const b = await safeJson(request);
  const t = b && typeof b.ticket === 'string' ? await verifyJWT(b.ticket, env.JWT_SECRET + TICKET_SALT) : null;
  const expired = { error: fail(env, 'انتهت مهلة الدخول — ادخل بالباسورد تاني', 401) };
  if (!t || t.t !== 'sa2fa' || !(t.until > Date.now())) return expired;
  const sa = await env.DB.prepare('SELECT * FROM super_admins WHERE id = ?').bind(t.admin_id).first();
  if (!sa || sa.active === 0 || passwordVersion(sa.salt) !== t.pv || !sa.totp_enabled_at) return expired;
  if (!(await checkRateLimit(env, `sa_2fa_admin:${sa.id}`, 10, 900))) return { error: fail(env, 'محاولات كتير — حاول تاني بعد 15 دقيقة', 429) };
  const code = String(b.code || '').trim();
  let how = null;
  const secret = await openSecret(env, sa.totp_secret);
  if (/^\d[\d\s]{5,7}$/.test(code) && secret && (await verifyTotp(secret, code))) how = 'totp';
  if (!how && code.replace(/[^A-Za-z0-9]/g, '').length === 10) {
    const r = await env.DB.prepare(`UPDATE sa_recovery_codes SET used_at = datetime('now') WHERE admin_id = ? AND code_hash = ? AND used_at IS NULL`)
      .bind(sa.id, await hashRecovery(code)).run();
    if (r.meta?.changes) how = 'recovery';
  }
  if (!how) {
    await audit(env, { action: 'sa_login_2fa_failed', entity: 'super_admin', entity_id: sa.id, request });
    return { error: fail(env, 'الكود غلط', 401) };
  }
  if (how === 'recovery') await audit(env, { action: 'sa_2fa_recovery_used', entity: 'super_admin', entity_id: sa.id, request });
  return { sa };
}

async function status({ env, superAdmin }) {
  const u = await env.DB.prepare('SELECT totp_enabled_at FROM super_admins WHERE id = ?').bind(superAdmin.admin_id).first();
  const left = await env.DB.prepare('SELECT COUNT(*) AS n FROM sa_recovery_codes WHERE admin_id = ? AND used_at IS NULL').bind(superAdmin.admin_id).first();
  return ok(env, { enabled: !!u?.totp_enabled_at, recovery_left: left?.n || 0 });
}

async function setup({ env, superAdmin }) {
  const u = await env.DB.prepare('SELECT email, totp_enabled_at FROM super_admins WHERE id = ?').bind(superAdmin.admin_id).first();
  if (u?.totp_enabled_at) return fail(env, 'التحقق بخطوتين متفعّل بالفعل', 409);
  const secret = newSecret();
  await env.DB.prepare('UPDATE super_admins SET totp_secret = ? WHERE id = ? AND totp_enabled_at IS NULL').bind(await sealSecret(env, secret), superAdmin.admin_id).run();
  return ok(env, { secret, uri: otpauthUri(secret, 'admin:' + (u?.email || 'team')) });
}

async function saveCodes(env, adminId, extra = []) {
  const codes = newRecoveryCodes();
  await env.DB.batch([
    env.DB.prepare('DELETE FROM sa_recovery_codes WHERE admin_id = ?').bind(adminId),
    ...(await Promise.all(codes.map(async c => env.DB.prepare('INSERT INTO sa_recovery_codes (admin_id, code_hash) VALUES (?, ?)').bind(adminId, await hashRecovery(c))))),
    ...extra,
  ]);
  return codes;
}

async function enable({ request, env, superAdmin }) {
  const b = await safeJson(request);
  const u = await env.DB.prepare('SELECT totp_secret, totp_enabled_at FROM super_admins WHERE id = ?').bind(superAdmin.admin_id).first();
  if (u?.totp_enabled_at) return fail(env, 'التحقق بخطوتين متفعّل بالفعل', 409);
  const secret = await openSecret(env, u?.totp_secret);
  if (!secret) return fail(env, 'ابدأ الإعداد من الأول', 400);
  if (!(await verifyTotp(secret, b?.code))) return fail(env, 'الكود غلط — اتأكد إن ساعة الموبايل مظبوطة', 400);
  const codes = await saveCodes(env, superAdmin.admin_id, [
    env.DB.prepare(`UPDATE super_admins SET totp_enabled_at = datetime('now') WHERE id = ?`).bind(superAdmin.admin_id),
  ]);
  await audit(env, { action: 'sa_2fa_enabled', entity: 'super_admin', entity_id: superAdmin.admin_id, request });
  return ok(env, { enabled: true, recovery_codes: codes });
}

async function newCodes({ request, env, superAdmin }) {
  if (!(await checkRateLimit(env, `sa_2fa_codes:${superAdmin.admin_id}`, 5, 900))) return fail(env, 'محاولات كتير — حاول بعد شوية', 429);
  const b = await safeJson(request);
  const u = await env.DB.prepare('SELECT totp_secret, totp_enabled_at FROM super_admins WHERE id = ?').bind(superAdmin.admin_id).first();
  const secret = u?.totp_enabled_at ? await openSecret(env, u.totp_secret) : null;
  if (!secret) return fail(env, 'التحقق بخطوتين مش متفعّل', 400);
  if (!(await verifyTotp(secret, b?.code))) return fail(env, 'الكود غلط', 400);
  const codes = await saveCodes(env, superAdmin.admin_id);
  await audit(env, { action: 'sa_2fa_recovery_regenerated', entity: 'super_admin', entity_id: superAdmin.admin_id, request });
  return ok(env, { recovery_codes: codes });
}

async function disable({ request, env, superAdmin }) {
  if (!(await checkRateLimit(env, `sa_2fa_off:${superAdmin.admin_id}`, 5, 600))) return fail(env, 'محاولات كتير، جرّب بعد 10 دقايق', 429);
  const b = await safeJson(request);
  const u = await env.DB.prepare('SELECT password_hash, salt FROM super_admins WHERE id = ?').bind(superAdmin.admin_id).first();
  if (!u || !isStr(b?.password, 200) || !(await verifyPassword(b.password, u.password_hash, u.salt))) return fail(env, 'الباسورد غلط', 400);
  await env.DB.batch([
    env.DB.prepare('UPDATE super_admins SET totp_secret = NULL, totp_enabled_at = NULL WHERE id = ?').bind(superAdmin.admin_id),
    env.DB.prepare('DELETE FROM sa_recovery_codes WHERE admin_id = ?').bind(superAdmin.admin_id),
  ]);
  await audit(env, { action: 'sa_2fa_disabled', entity: 'super_admin', entity_id: superAdmin.admin_id, request });
  return ok(env, { enabled: false });
}

// كل واحد بيتحكم في حسابه هو بس (superAdmin.admin_id من التوكن)
export const routes = [
  { method: 'GET',  path: '/api/superadmin/me/2fa',          handler: status },
  { method: 'POST', path: '/api/superadmin/me/2fa/setup',    handler: setup },
  { method: 'POST', path: '/api/superadmin/me/2fa/enable',   handler: enable },
  { method: 'POST', path: '/api/superadmin/me/2fa/recovery', handler: newCodes },
  { method: 'POST', path: '/api/superadmin/me/2fa/disable',  handler: disable },
];

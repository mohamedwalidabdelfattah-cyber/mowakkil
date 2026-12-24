import { ok, fail } from '../lib/response.js';
import { hashPassword, verifyPassword } from '../lib/crypto.js';
import { signJWT, verifyJWT } from '../lib/jwt.js';
import { newSecret, verifyTotp, otpauthUri, sealSecret, openSecret, newRecoveryCodes, hashRecovery } from '../lib/totp.js';
import { passwordVersion, revokeTokensBefore } from '../lib/auth.js';
import { checkRateLimit, peekRateLimit } from '../lib/rate-limit.js';
import { audit } from '../lib/audit.js';
import { phoneVariants } from '../lib/phone.js';
import { isValidEmail, isStr, safeJson } from '../lib/validation.js';
import { requireLimit } from '../middleware/feature-gate.js';
import { alertOwner } from '../lib/monitor.js';

// ============================================================
// Public routes
// ============================================================
export const publicRoutes = [
  { method: 'POST', path: '/api/auth/setup', handler: setup },
  { method: 'POST', path: '/api/auth/login', handler: login },
  { method: 'POST', path: '/api/auth/forgot', handler: forgotPassword },
  // الخطوة التانية في الدخول (لو المدير مفعّل التحقق بخطوتين)
  { method: 'POST', path: '/api/auth/2fa', handler: loginSecondStep },
];

// ============================================================
// Protected routes
// ============================================================
export const protectedRoutes = [
  { method: 'PATCH', path: '/api/auth/me',       handler: updateMe },
  { method: 'PATCH', path: '/api/auth/password', handler: changePassword },
  { method: 'POST',  path: '/api/auth/logout-all', handler: logoutAll },
  { method: 'POST',  path: '/api/auth/users',    handler: createUser, adminOnly: true },
  // التحقق بخطوتين (اختياري، لمدير المكتب)
  { method: 'GET',   path: '/api/auth/2fa/status',  handler: twoFaStatus, adminOnly: true },
  { method: 'POST',  path: '/api/auth/2fa/setup',   handler: twoFaSetup, adminOnly: true },
  { method: 'POST',  path: '/api/auth/2fa/enable',  handler: twoFaEnable, adminOnly: true },
  { method: 'POST',  path: '/api/auth/2fa/disable', handler: twoFaDisable, adminOnly: true },
  { method: 'POST',  path: '/api/auth/2fa/recovery', handler: twoFaNewCodes, adminOnly: true },
];

// ------------------------------------------------------------
async function setup({ request, env }) {
  if (request.headers.get('x-setup-key') !== env.SETUP_KEY) {
    return fail(env, 'setup key غلط', 403);
  }

  const count = await env.DB.prepare(`SELECT COUNT(*) as c FROM offices`).first();
  if ((count?.c || 0) > 0) return fail(env, 'setup مقفول', 403);

  const b = await safeJson(request);
  if (!b) return fail(env, 'JSON غلط', 400);
  if (!isValidEmail(b.email)) return fail(env, 'صيغة الإيميل غلط', 400);
  if (!isStr(b.password, 200) || b.password.length < 8) {
    return fail(env, 'كلمة السر لازم 8 حروف على الأقل', 400);
  }

  const trialEnds = new Date(Date.now() + 15 * 86400000).toISOString();
  const off = await env.DB.prepare(
    `INSERT INTO offices (name, name_ar, status, trial_ends_at) VALUES (?,?,?,?)`
  ).bind(b.office_name || 'مكتبي', b.office_name || null, 'trial', trialEnds).run();
  const office_id = off.meta.last_row_id;

  const { hash, salt } = await hashPassword(b.password);
  const u = await env.DB.prepare(
    `INSERT INTO users (office_id, email, password_hash, full_name, role, salt)
     VALUES (?,?,?,?,?,?)`
  ).bind(office_id, b.email, hash, b.full_name || null, 'admin', salt).run();

  await audit(env, {
    office_id, user_id: u.meta.last_row_id,
    action: 'setup', entity: 'office', entity_id: office_id, request,
  });

  return ok(env, { office_id, user_id: u.meta.last_row_id, trial_ends_at: trialEnds }, 201);
}

// ------------------------------------------------------------
const LOGIN_FAILS_PER_DEVICE = 10;
const LOGIN_FAILS_PER_ACCOUNT = 50;

async function login({ request, env }) {
  const ip = request.headers.get('cf-connecting-ip') || 'unknown';
  if (!(await checkRateLimit(env, `login:${ip}`, 15, 60))) {
    return fail(env, 'حاول تاني بعد دقيقة', 429);
  }

  const b = await safeJson(request);
  if (!b) return fail(env, 'JSON غلط', 400);

  const identifier = (b.email || '').trim();
  if (!identifier) return fail(env, 'اكتب الإيميل أو رقم الهاتف', 400);
  if (!isStr(b.password, 200)) return fail(env, 'بيانات الدخول غلط', 401);

  // الرقم ممكن يتكتب بأي شكل (010… / +2010… / 2010…) ويكون اتحفظ بالشكل القديم — بنجرب كل الأشكال
  const variants = phoneVariants(identifier);
  const phones = variants.length ? variants : [identifier];
  const user = await env.DB.prepare(
    `SELECT * FROM users WHERE email = ? OR phone IN (${phones.map(() => '?').join(',')}) ORDER BY (email = ?) DESC LIMIT 1`
  ).bind(identifier, ...phones, identifier).first();

  // قفل بعد محاولات غلط كتير — على مستويين عشان محدش من برا يقدر يقفل حساب المالك بسهولة:
  //  - نفس الجهاز (IP) على نفس الحساب: 10 غلط في 15 دقيقة → الجهاز ده بس يستنى 15 دقيقة
  //  - الحساب من كل الأجهزة: 50 غلط متتالي → الحساب يتقفل 15 دقيقة
  if (user) {
    if (user.locked_until && new Date(user.locked_until) > new Date()) {
      return fail(env, 'الحساب مقفول مؤقتًا بسبب محاولات دخول غلط كتير — حاول تاني بعد 15 دقيقة', 423);
    }
    if ((await peekRateLimit(env, `login_fail:${user.id}:${ip}`, 900)) >= LOGIN_FAILS_PER_DEVICE) {
      return fail(env, 'محاولات غلط كتير — حاول تاني بعد 15 دقيقة', 429);
    }
  }

  if (!user || !(await verifyPassword(b.password || '', user.password_hash, user.salt))) {
    if (user) {
      await checkRateLimit(env, `login_fail:${user.id}:${ip}`, 1000, 900);
      const lockAt = new Date(Date.now() + 15 * 60000).toISOString();
      await env.DB.prepare(
        `UPDATE users SET
           locked_until = CASE WHEN COALESCE(failed_logins, 0) + 1 >= ? THEN ? ELSE locked_until END,
           failed_logins = CASE WHEN COALESCE(failed_logins, 0) + 1 >= ? THEN 0 ELSE COALESCE(failed_logins, 0) + 1 END
         WHERE id = ?`
      ).bind(LOGIN_FAILS_PER_ACCOUNT, lockAt, LOGIN_FAILS_PER_ACCOUNT, user.id).run();
    }
    // لو الحساب معروف: يتسجل في سجل المكتب (من غير ما نكتب الإيميل/الرقم). لو مش معروف: السجل العام بس، والمعرّف متخبّي.
    await audit(env, user
      ? { office_id: user.office_id, user_id: user.id, action: 'login_failed', entity: 'user', entity_id: user.id, request }
      : { action: 'login_failed', entity: 'user', request, metadata: { identifier: maskIdentifier(identifier) } });
    return fail(env, 'بيانات الدخول غلط', 401);
  }
  if (user.active === 0) return fail(env, 'الحساب موقوف', 403);

  const office = await env.DB.prepare(
    `SELECT status, trial_ends_at FROM offices WHERE id = ?`
  ).bind(user.office_id).first();
  if (!office) return fail(env, 'المكتب غير موجود', 403);

  // التحقق بخطوتين: الباسورد صح، بس لسه محتاجين الكود — بنرجّع تذكرة قصيرة (5 دقايق) مش توكن دخول
  if (user.totp_enabled_at && user.totp_secret) {
    const ticket = await signJWT({ t: '2fa', user_id: user.id, pv: passwordVersion(user.salt), until: Date.now() + 5 * 60000 }, env.JWT_SECRET + TICKET_SALT);
    return ok(env, { need_2fa: true, ticket });
  }
  return issueLogin(env, user, office, request);
}

const TICKET_SALT = '|2fa-ticket'; // سر مختلف: التذكرة عمرها ما تنفع كتوكن دخول

async function issueLogin(env, user, office, request, extraAudit = null) {
  await env.DB.prepare(
    `UPDATE users SET last_login_at = datetime('now'), failed_logins = 0 WHERE id = ?`
  ).bind(user.id).run();

  const token = await signJWT(
    { user_id: user.id, office_id: user.office_id, role: user.role, name: user.full_name, pv: passwordVersion(user.salt) },
    env.JWT_SECRET
  );

  await audit(env, {
    office_id: user.office_id, user_id: user.id,
    action: 'login', entity: 'user', entity_id: user.id, request, metadata: extraAudit,
  });

  return ok(env, {
    token,
    role: user.role,
    office_id: user.office_id,
    name: user.full_name,
    office_status: office.status,
    trial_ends_at: office.trial_ends_at,
  });
}

// ------------------------------------------------------------
async function updateMe({ request, env, authUser, officeId }) {
  const b = await safeJson(request);
  if (!b) return fail(env, 'JSON غلط', 400);

  if (b.email) {
    if (!isValidEmail(b.email)) return fail(env, 'صيغة الإيميل غلط', 400);
    const existing = await env.DB.prepare(
      `SELECT id FROM users WHERE email = ? AND id != ?`
    ).bind(b.email, authUser.user_id).first();
    if (existing) return fail(env, 'الإيميل ده مستخدم بالفعل', 409);
  }

  await env.DB.prepare(
    `UPDATE users SET full_name = COALESCE(?, full_name), email = COALESCE(?, email)
     WHERE id = ? AND office_id = ?`
  ).bind(b.full_name ?? null, b.email ?? null, authUser.user_id, officeId).run();

  await audit(env, {
    office_id: officeId, user_id: authUser.user_id,
    action: 'update', entity: 'user', entity_id: authUser.user_id, request,
  });
  return ok(env, { updated: true });
}

// ------------------------------------------------------------
async function changePassword({ request, env, authUser, officeId }) {
  const b = await safeJson(request);
  if (!b) return fail(env, 'JSON غلط', 400);
  if (!isStr(b.new_password, 200) || b.new_password.length < 8) {
    return fail(env, 'كلمة السر الجديدة لازم 8 حروف على الأقل', 400);
  }

  const user = await env.DB.prepare(
    `SELECT * FROM users WHERE id = ? AND office_id = ?`
  ).bind(authUser.user_id, officeId).first();

  if (!user || !(await verifyPassword(b.old_password || '', user.password_hash, user.salt))) {
    return fail(env, 'كلمة السر الحالية غلط', 401);
  }

  const { hash, salt } = await hashPassword(b.new_password);
  await env.DB.prepare(
    `UPDATE users SET password_hash = ?, salt = ? WHERE id = ? AND office_id = ?`
  ).bind(hash, salt, authUser.user_id, officeId).run();

  // كل الأجهزة التانية بتخرج؛ الجهاز ده بياخد توكن جديد
  await revokeTokensBefore(env, authUser.user_id);
  const token = await freshToken(env, user, salt);

  await audit(env, {
    office_id: officeId, user_id: authUser.user_id,
    action: 'password_change', entity: 'user', entity_id: authUser.user_id, request,
  });
  return ok(env, { updated: true, token });
}

/** توكن جديد للجهاز الحالي (بعد تغيير كلمة السر أو الخروج من كل الأجهزة). */
async function freshToken(env, user, salt) {
  return signJWT(
    { user_id: user.id, office_id: user.office_id, role: user.role, name: user.full_name, pv: passwordVersion(salt) },
    env.JWT_SECRET
  );
}

// ------------------------------------------------------------
// خروج من كل الأجهزة: محتاج كلمة السر، وبيغيّر «نسخة» كلمة السر (نفس كلمة السر بـ salt جديد)
// فكل التوكنات القديمة بتبطل فوراً — والجهاز الحالي بياخد توكن جديد.
async function logoutAll({ request, env, authUser, officeId }) {
  const b = await safeJson(request);
  if (!b) return fail(env, 'JSON غلط', 400);
  const user = await env.DB.prepare(
    `SELECT * FROM users WHERE id = ? AND office_id = ?`
  ).bind(authUser.user_id, officeId).first();
  if (!user || !(await verifyPassword(b.password || '', user.password_hash, user.salt))) {
    return fail(env, 'كلمة السر غلط', 401);
  }
  const { hash, salt } = await hashPassword(b.password);
  await env.DB.prepare(
    `UPDATE users SET password_hash = ?, salt = ? WHERE id = ? AND office_id = ?`
  ).bind(hash, salt, user.id, officeId).run();
  await revokeTokensBefore(env, user.id);
  const token = await freshToken(env, user, salt);
  await audit(env, {
    office_id: officeId, user_id: user.id,
    action: 'logout_all', entity: 'user', entity_id: user.id, request,
  });
  return ok(env, { done: true, token });
}

// ------------------------------------------------------------
async function createUser({ request, env, authUser, officeId }) {
  const b = await safeJson(request);
  if (!b) return fail(env, 'JSON غلط', 400);
  if (!isValidEmail(b.email)) return fail(env, 'صيغة الإيميل غلط', 400);
  if (!isStr(b.password, 200) || b.password.length < 8) {
    return fail(env, 'كلمة السر لازم 8 حروف على الأقل', 400);
  }

  // ✅ التحقق من الحد الأقصى للمستخدمين
  const currentCount = await env.DB.prepare(
    `SELECT COUNT(*) as c FROM users WHERE office_id = ?`
  ).bind(officeId).first();

  const adminsCount = await env.DB.prepare(
    `SELECT COUNT(*) as c FROM users WHERE office_id = ? AND role = 'admin'`
  ).bind(officeId).first();

  const limitFail = await requireLimit(
    env, officeId, 'max_users',
    currentCount?.c || 0,
    { excludeAdmins: adminsCount?.c || 0 }
  );
  if (limitFail) return limitFail;

  const allowedRoles = ['admin', 'lawyer'];
  const role = allowedRoles.includes(b.role) ? b.role : 'lawyer';

  const existing = await env.DB.prepare(`SELECT id FROM users WHERE email = ?`).bind(b.email).first();
  if (existing) return fail(env, 'الإيميل ده مستخدم بالفعل', 409);

  const { hash, salt } = await hashPassword(b.password);
  const r = await env.DB.prepare(
    `INSERT INTO users (office_id, email, password_hash, full_name, role, salt)
     VALUES (?,?,?,?,?,?)`
  ).bind(officeId, b.email, hash, b.full_name || null, role, salt).run();

  await audit(env, {
    office_id: officeId, user_id: authUser.user_id,
    action: 'create', entity: 'user', entity_id: r.meta.last_row_id, request,
  });
  return ok(env, { id: r.meta.last_row_id }, 201);
}
// ============================================================
// «نسيت كلمة السر»: بيسجّل طلب بيوصل للسوبر أدمن (اللي بيبعت كلمة سر مؤقتة واتساب)
// الرد واحد دايمًا سواء الرقم موجود أو لأ، عشان محدش يعرف مين عنده حساب
// ============================================================
async function forgotPassword({ request, env, ctx }) {
  const ip = request.headers.get('cf-connecting-ip') || 'unknown';
  if (!(await checkRateLimit(env, `forgot:${ip}`, 5, 3600))) {
    return fail(env, 'طلبات كتير — حاول تاني بعد شوية أو كلمنا واتساب', 429);
  }
  const b = await safeJson(request);
  const identifier = String(b?.identifier || '').trim().slice(0, 120);
  if (!identifier) return fail(env, 'اكتب رقم الموبايل أو الإيميل', 400);

  const variants = phoneVariants(identifier);
  const phones = variants.length ? variants : [identifier];
  const user = await env.DB.prepare(
    `SELECT u.id, u.office_id, u.full_name, u.phone, u.role, o.name AS office_name, o.name_ar AS office_name_ar
     FROM users u LEFT JOIN offices o ON o.id = u.office_id
     WHERE u.email = ? OR u.phone IN (${phones.map(() => '?').join(',')}) ORDER BY (u.email = ?) DESC LIMIT 1`
  ).bind(identifier, ...phones, identifier).first();

  if (user) {
    // طلب واحد مفتوح لكل مستخدم يكفي
    const open = await env.DB.prepare(
      `SELECT id FROM password_reset_requests WHERE user_id = ? AND status = 'pending' LIMIT 1`
    ).bind(user.id).first();
    if (!open) {
      await env.DB.prepare(
        `INSERT INTO password_reset_requests (user_id, office_id, identifier, ip) VALUES (?,?,?,?)`
      ).bind(user.id, user.office_id, identifier, ip).run();
      const office = user.office_name_ar || user.office_name || '';
      const job = alertOwner(env, {
        key: `pwreq:${user.id}`, everySec: 1800,
        title: '🔑 طلب «نسيت كلمة السر»',
        body: `${user.full_name || ''} — ${office} — ${user.phone || identifier}. افتح لوحة السوبر أدمن وابعتله كلمة سر مؤقتة.`,
      }).catch(() => {});
      if (ctx?.waitUntil) ctx.waitUntil(job); else await job;
    }
    await audit(env, { office_id: user.office_id, action: 'password_reset_requested', entity: 'user', entity_id: user.id, request });
  }
  return ok(env, { received: true });
}

/** a***@x.com / 010****5678 — عشان سجل المحاولات الغلط ما يبقاش فيه بيانات كاملة */
export function maskIdentifier(v) {
  const t = String(v || '').trim();
  if (t.includes('@')) { const [u, d] = t.split('@'); return `${u.slice(0, 1)}***@${d}`; }
  return t.length > 6 ? `${t.slice(0, 3)}****${t.slice(-4)}` : '***';
}

// ============================================================
// التحقق بخطوتين
// ============================================================
/** POST /api/auth/2fa { ticket, code } — code = 6 أرقام من التطبيق أو كود استرجاع */
async function loginSecondStep({ request, env }) {
  const ip = request.headers.get('cf-connecting-ip') || 'unknown';
  if (!(await checkRateLimit(env, `login2fa:${ip}`, 10, 300))) return fail(env, 'محاولات كتير — حاول تاني بعد 5 دقايق', 429);
  const b = await safeJson(request);
  const t = b && typeof b.ticket === 'string' ? await verifyJWT(b.ticket, env.JWT_SECRET + TICKET_SALT) : null;
  if (!t || t.t !== '2fa' || !(t.until > Date.now())) return fail(env, 'انتهت مهلة الدخول — ادخل بالباسورد تاني', 401);
  const user = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(t.user_id).first();
  if (!user || user.active === 0 || passwordVersion(user.salt) !== t.pv || !user.totp_enabled_at) return fail(env, 'انتهت مهلة الدخول — ادخل بالباسورد تاني', 401);
  if (!(await checkRateLimit(env, `login2fa_user:${user.id}`, 10, 900))) return fail(env, 'محاولات كتير — حاول تاني بعد 15 دقيقة', 429);
  const code = String(b.code || '').trim();
  let how = null;
  const secret = await openSecret(env, user.totp_secret);
  if (/^\d[\d\s]{5,7}$/.test(code) && secret && (await verifyTotp(secret, code))) how = 'totp';
  if (!how && code.replace(/[^A-Za-z0-9]/g, '').length === 10) {
    const h = await hashRecovery(code);
    const r = await env.DB.prepare(`UPDATE user_recovery_codes SET used_at = datetime('now') WHERE user_id = ? AND code_hash = ? AND used_at IS NULL`).bind(user.id, h).run();
    if (r.meta?.changes) how = 'recovery';
  }
  if (!how) {
    await audit(env, { office_id: user.office_id, user_id: user.id, action: 'login_2fa_failed', entity: 'user', entity_id: user.id, request });
    return fail(env, 'الكود غلط', 401);
  }
  if (how === 'recovery') await audit(env, { office_id: user.office_id, user_id: user.id, action: '2fa_recovery_used', entity: 'user', entity_id: user.id, request });
  const office = await env.DB.prepare('SELECT status, trial_ends_at FROM offices WHERE id = ?').bind(user.office_id).first();
  if (!office) return fail(env, 'المكتب غير موجود', 403);
  return issueLogin(env, user, office, request, { second_step: how });
}

async function twoFaStatus({ env, authUser }) {
  const u = await env.DB.prepare('SELECT totp_enabled_at FROM users WHERE id = ?').bind(authUser.user_id).first();
  const left = await env.DB.prepare('SELECT COUNT(*) AS n FROM user_recovery_codes WHERE user_id = ? AND used_at IS NULL').bind(authUser.user_id).first();
  return ok(env, { enabled: !!u?.totp_enabled_at, enabled_at: u?.totp_enabled_at || null, recovery_left: left?.n || 0 });
}

/** سر جديد (لسه مش متفعّل لحد ما الكود يتأكد) */
async function twoFaSetup({ env, authUser }) {
  const u = await env.DB.prepare('SELECT email, phone, totp_enabled_at FROM users WHERE id = ?').bind(authUser.user_id).first();
  if (u?.totp_enabled_at) return fail(env, 'التحقق بخطوتين متفعّل بالفعل', 409);
  const secret = newSecret();
  await env.DB.prepare('UPDATE users SET totp_secret = ? WHERE id = ? AND totp_enabled_at IS NULL').bind(await sealSecret(env, secret), authUser.user_id).run();
  return ok(env, { secret, uri: otpauthUri(secret, u?.email || u?.phone || 'office') });
}

/** تأكيد بالكود → التفعيل + 10 أكواد استرجاع بتظهر مرة واحدة */
async function twoFaEnable({ request, env, authUser, officeId }) {
  const b = await safeJson(request);
  const u = await env.DB.prepare('SELECT totp_secret, totp_enabled_at FROM users WHERE id = ?').bind(authUser.user_id).first();
  if (u?.totp_enabled_at) return fail(env, 'التحقق بخطوتين متفعّل بالفعل', 409);
  const secret = await openSecret(env, u?.totp_secret);
  if (!secret) return fail(env, 'ابدأ الإعداد من الأول', 400);
  if (!(await verifyTotp(secret, b?.code))) return fail(env, 'الكود غلط — اتأكد إن ساعة الموبايل مظبوطة', 400);
  const codes = newRecoveryCodes();
  await env.DB.batch([
    env.DB.prepare('DELETE FROM user_recovery_codes WHERE user_id = ?').bind(authUser.user_id),
    ...(await Promise.all(codes.map(async c => env.DB.prepare('INSERT INTO user_recovery_codes (user_id, code_hash) VALUES (?, ?)').bind(authUser.user_id, await hashRecovery(c))))),
    env.DB.prepare(`UPDATE users SET totp_enabled_at = datetime('now') WHERE id = ?`).bind(authUser.user_id),
  ]);
  await audit(env, { office_id: officeId, user_id: authUser.user_id, action: '2fa_enabled', entity: 'user', entity_id: authUser.user_id, request });
  return ok(env, { enabled: true, recovery_codes: codes });
}

/** الإيقاف محتاج الباسورد */
async function twoFaDisable({ request, env, authUser, officeId }) {
  const b = await safeJson(request);
  const u = await env.DB.prepare('SELECT password_hash, salt FROM users WHERE id = ?').bind(authUser.user_id).first();
  if (!u || !isStr(b?.password, 200) || !(await verifyPassword(b.password, u.password_hash, u.salt))) return fail(env, 'الباسورد غلط', 400);
  await env.DB.batch([
    env.DB.prepare('UPDATE users SET totp_secret = NULL, totp_enabled_at = NULL WHERE id = ?').bind(authUser.user_id),
    env.DB.prepare('DELETE FROM user_recovery_codes WHERE user_id = ?').bind(authUser.user_id),
  ]);
  await audit(env, { office_id: officeId, user_id: authUser.user_id, action: '2fa_disabled', entity: 'user', entity_id: authUser.user_id, request });
  return ok(env, { enabled: false });
}

/** أكواد استرجاع جديدة (القديمة بتبطل) — محتاج كود حالي من التطبيق */
async function twoFaNewCodes({ request, env, authUser, officeId }) {
  if (!(await checkRateLimit(env, `2fa_codes:${authUser.user_id}`, 5, 900))) return fail(env, 'محاولات كتير — حاول بعد شوية', 429);
  const b = await safeJson(request);
  const u = await env.DB.prepare('SELECT totp_secret, totp_enabled_at FROM users WHERE id = ?').bind(authUser.user_id).first();
  const secret = u?.totp_enabled_at ? await openSecret(env, u.totp_secret) : null;
  if (!secret) return fail(env, 'التحقق بخطوتين مش متفعّل', 400);
  if (!(await verifyTotp(secret, b?.code))) return fail(env, 'الكود غلط', 400);
  const codes = newRecoveryCodes();
  await env.DB.batch([
    env.DB.prepare('DELETE FROM user_recovery_codes WHERE user_id = ?').bind(authUser.user_id),
    ...(await Promise.all(codes.map(async c => env.DB.prepare('INSERT INTO user_recovery_codes (user_id, code_hash) VALUES (?, ?)').bind(authUser.user_id, await hashRecovery(c))))),
  ]);
  await audit(env, { office_id: officeId, user_id: authUser.user_id, action: '2fa_recovery_regenerated', entity: 'user', entity_id: authUser.user_id, request });
  return ok(env, { recovery_codes: codes });
}


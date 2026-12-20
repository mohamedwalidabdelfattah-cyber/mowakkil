import { verifyJWT } from './jwt.js';

const USER_CACHE = new Map();

/** «نسخة كلمة السر» بتتحط في التوكن: لما كلمة السر تتغيّر (salt جديد) كل التوكنات القديمة بتبطل. */
export function passwordVersion(salt) {
  return String(salt || '').slice(0, 12);
}

/** «خروج من كل الأجهزة»: أي توكن اتعمل قبل الوقت ده يبطل (KV — للتوكنات القديمة اللي مفيهاش نسخة كلمة السر). */
export async function revokeTokensBefore(env, userId) {
  try {
    await env.RATE_LIMIT_KV?.put(`tva:${userId}`, String(Math.floor(Date.now() / 1000)), { expirationTtl: 60 * 60 * 24 * 15 });
  } catch {}
  USER_CACHE.clear();
}

export async function getAuthUser(request, env) {
  const auth = request.headers.get('authorization') || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : null;
  if (!token) return null;

  const payload = await verifyJWT(token, env.JWT_SECRET);
  if (!payload) return null;

  if (payload.super === true) return payload;

  // كاش قصير داخل الـ isolate (20 ثانية) — بيوفّر استعلام users في كل طلب
  const key = `${payload.user_id}:${payload.office_id}`;
  let hit = USER_CACHE.get(key);
  // الكاش قديم عن التوكن ده (كلمة السر اتغيّرت في isolate تاني) → نقرا من القاعدة تاني
  if (hit && hit.user && payload.pv !== undefined && payload.pv !== passwordVersion(hit.user.salt)) hit = null;
  let user;
  if (hit && hit.exp > Date.now()) {
    user = hit.user;
  } else {
    user = await env.DB.prepare(
      `SELECT id, office_id, role, email, full_name, active, salt
       FROM users WHERE id = ? AND office_id = ?`
    ).bind(payload.user_id, payload.office_id).first();
    if (user) {
      let tva = 0;
      try { tva = parseInt((await env.RATE_LIMIT_KV?.get(`tva:${user.id}`)) || '0', 10); } catch {}
      user = { ...user, tva };
    }
    if (USER_CACHE.size > 500) USER_CACHE.clear();
    USER_CACHE.set(key, { user, exp: Date.now() + 20_000 });
  }

  if (!user) return null;
  if (user.active === 0) return null;
  if (user.role !== payload.role) return null;
  // كلمة السر اتغيّرت بعد التوكن ده → يبطل
  if (payload.pv !== undefined && payload.pv !== passwordVersion(user.salt)) return null;
  // «خروج من كل الأجهزة» بعد ما التوكن اتعمل → يبطل
  if (user.tva && (payload.iat || 0) < user.tva) return null;

  return {
    user_id:   user.id,
    office_id: user.office_id,
    role:      user.role,
    email:     user.email,
    name:      user.full_name,
  };
}
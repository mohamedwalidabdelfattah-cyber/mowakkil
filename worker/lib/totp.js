// worker/lib/totp.js — التحقق بخطوتين (TOTP، RFC 6238) بـ WebCrypto: كود 6 أرقام كل 30 ثانية من تطبيق
// زي Google Authenticator أو Microsoft Authenticator. والسر بيتخزن متشفّر (AES-GCM) مش نص عادي.
import { b64url, b64urlToBuf, strToBuf, bufToStr, timingSafeEqual } from './crypto.js';

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function base32Encode(bytes) {
  let bits = 0, value = 0, out = '';
  for (const b of bytes) {
    value = (value << 8) | b; bits += 8;
    while (bits >= 5) { out += B32[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(str) {
  const s = String(str || '').toUpperCase().replace(/[\s=-]/g, '');
  let bits = 0, value = 0; const out = [];
  for (const ch of s) {
    const i = B32.indexOf(ch);
    if (i < 0) throw new Error('bad base32');
    value = (value << 5) | i; bits += 5;
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; }
  }
  return new Uint8Array(out);
}

export const newSecret = () => base32Encode(crypto.getRandomValues(new Uint8Array(20)));

/** الكود لفترة معينة (counter = floor(time / 30)) */
export async function hotp(secretB32, counter) {
  const key = await crypto.subtle.importKey('raw', base32Decode(secretB32), { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']);
  const msg = new ArrayBuffer(8);
  const view = new DataView(msg);
  view.setUint32(0, Math.floor(counter / 2 ** 32));
  view.setUint32(4, counter >>> 0);
  const h = new Uint8Array(await crypto.subtle.sign('HMAC', key, msg));
  const o = h[h.length - 1] & 15;
  const n = ((h[o] & 127) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
  return String(n % 1e6).padStart(6, '0');
}

/** بنقبل الكود الحالي واللي قبله واللي بعده (فرق ساعة الموبايل لحد 30 ثانية) */
export async function verifyTotp(secretB32, code, now = Date.now()) {
  const c = String(code || '').replace(/\D/g, '');
  if (c.length !== 6) return false;
  const t = Math.floor(now / 1000 / 30);
  for (const d of [0, -1, 1]) if (timingSafeEqual(await hotp(secretB32, t + d), c)) return true;
  return false;
}

export function otpauthUri(secretB32, label, issuer = 'Mowakkil') {
  return `otpauth://totp/${encodeURIComponent(issuer)}:${encodeURIComponent(label)}?secret=${secretB32}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`;
}

// ── تشفير السر ──
async function aesKey(env) {
  const raw = await crypto.subtle.digest('SHA-256', strToBuf('mowakkil-totp:' + (env.TOTP_KEY || env.JWT_SECRET)));
  return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
}
export async function sealSecret(env, secretB32) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await aesKey(env), strToBuf(secretB32));
  return `v1.${b64url(iv)}.${b64url(ct)}`;
}
export async function openSecret(env, sealed) {
  const [v, iv, ct] = String(sealed || '').split('.');
  if (v !== 'v1') return null;
  try { return bufToStr(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64urlToBuf(iv) }, await aesKey(env), b64urlToBuf(ct))); }
  catch { return null; }
}

// ── أكواد الاسترجاع (10 أكواد، كل واحد مرة واحدة، متخزنين hash بس) ──
export function newRecoveryCodes(n = 10) {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  return Array.from({ length: n }, () => {
    const r = crypto.getRandomValues(new Uint8Array(10));
    const s = Array.from(r, b => A[b % A.length]).join('');
    return `${s.slice(0, 5)}-${s.slice(5)}`;
  });
}
export async function hashRecovery(code) {
  const norm = String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  return b64url(await crypto.subtle.digest('SHA-256', strToBuf('mowakkil-rc:' + norm)));
}

// admin/js/api.js — طلبات لوحة الإدارة (توكن الإدارة بس، مفيش أي حاجة من تطبيق المكاتب)
import { API_BASE, SA_TOKEN_KEY } from './config.js';

export function getSAToken() { try { return localStorage.getItem(SA_TOKEN_KEY) || ''; } catch { return ''; } }
export function setSAToken(t) { localStorage.setItem(SA_TOKEN_KEY, t); }
export function clearSAToken() { localStorage.removeItem(SA_TOKEN_KEY); }

// لو الحساب اتوقف أو التوكن خلص → نرجع لشاشة الدخول
let onExpired = () => {};
export function onAuthExpired(fn) { onExpired = fn; }

export async function saApi(path, opts = {}) {
  const headers = { ...(opts.headers || {}) };
  const t = getSAToken();
  if (t) headers.authorization = 'Bearer ' + t;
  if (opts.body && !headers['content-type']) headers['content-type'] = 'application/json';
  return fetch(API_BASE + path, { ...opts, headers });
}

export async function saApiJson(path, opts = {}) {
  const res = await saApi(path, opts);
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    if (res.status === 401) onExpired();
    const e = new Error(err.error || `HTTP ${res.status}`);
    e.status = res.status; e.data = err;
    throw e;
  }
  return res.json();
}

export async function login(email, password) {
  const r = await fetch(API_BASE + '/api/superadmin/login', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password }),
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || 'خطأ في الدخول');
  if (d.need_2fa) return d; // التحقق بخطوتين: الشاشة بتطلب الكود
  if (!d.token) throw new Error('لم يتم استلام توكن');
  setSAToken(d.token);
  return d;
}

/** الخطوة التانية في الدخول: كود 6 أرقام أو كود استرجاع */
export async function loginSecondStep(ticket, code) {
  const r = await fetch(API_BASE + '/api/superadmin/login/2fa', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ticket, code }),
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(d.error || 'الكود غلط'); e.expired = r.status === 401 && /مهلة/.test(d.error || ''); throw e; }
  if (!d.token) throw new Error('لم يتم استلام توكن');
  setSAToken(d.token);
  return d;
}

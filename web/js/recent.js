// web/js/recent.js
// «آخر حاجات فتحتها» في الرئيسية: آخر قضايا وموكلين اتفتحوا — على الجهاز بس (من غير طلب للسيرفر)،
// ولكل مستخدم لوحده.
import { getToken } from './api.js';

const MAX = 8;
const key = () => 'mowakkil_recent_' + String(getToken() || '').slice(-12);

export function recentItems() {
  try {
    const v = JSON.parse(localStorage.getItem(key()) || '[]');
    return Array.isArray(v) ? v.filter(r => r && (r.kind === 'case' || r.kind === 'client') && Number(r.id) > 0) : [];
  } catch { return []; }
}

export function rememberRecent(kind, id, label, sub = '') {
  if (!id || !label) return;
  try {
    const list = recentItems().filter(r => !(r.kind === kind && Number(r.id) === Number(id)));
    list.unshift({ kind, id: Number(id), label: String(label).slice(0, 80), sub: String(sub || '').slice(0, 80) });
    localStorage.setItem(key(), JSON.stringify(list.slice(0, MAX)));
  } catch {}
}

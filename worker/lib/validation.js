export const isValidEmail = e =>
  typeof e === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);

export const isStr = (s, max = 500) =>
  typeof s === 'string' && s.trim().length > 0 && s.length <= max;

export const toInt = v => {
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? n : null;
};

export async function safeJson(request) {
  try { return await request.json(); }
  catch { return null; }
}
// ---------------- التواريخ والأوقات ----------------
/** تاريخ حقيقي بصيغة YYYY-MM-DD (يرفض 30 فبراير) وفي مدى معقول (2000–2100). */
export function isRealDate(day) {
  const s = String(day ?? '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(s + 'T00:00:00Z');
  if (isNaN(d) || d.toISOString().slice(0, 10) !== s) return false;
  const y = Number(s.slice(0, 4));
  return y >= 2000 && y <= 2100;
}

/** وقت HH:MM (24 ساعة). */
export function isTime(t) {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(String(t ?? ''));
}

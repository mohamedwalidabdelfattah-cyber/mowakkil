// «النهارده» بتوقيت المكتب (مصر/السعودية) بدل توقيت جرينتش —
// من غير كده من 12 بالليل لـ 2 (أو 3) الصبح الأجندة والمهام كانت بتحسب على امبارح.
import { countryProfile, officeCountry } from './country.js';

const fmtCache = new Map();
function fmt(timeZone) {
  if (!fmtCache.has(timeZone)) {
    fmtCache.set(timeZone, new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }));
  }
  return fmtCache.get(timeZone);
}

/** YYYY-MM-DD في المنطقة الزمنية دي (الافتراضي القاهرة). */
export function localDay(timeZone = 'Africa/Cairo', at = Date.now()) {
  try { return fmt(timeZone).format(new Date(at)); }
  catch { return new Date(at).toISOString().slice(0, 10); }
}

/** يزوّد أيام على تاريخ YYYY-MM-DD. */
export function addDays(day, n) {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** النهارده بتوقيت دولة المكتب. */
export async function officeToday(env, officeId) {
  const country = await officeCountry(env, officeId);
  return localDay(countryProfile(country)?.timezone || 'Africa/Cairo');
}

// web/js/roll.js
// الرول اليومي + «سجّل القرار» بعد الجلسة — منطق صافي (من غير DOM)، بيتختبر في tests/roll.test.js
// والسيرفر بيستخدم نفس القوايم.

export const DECISION_TYPES = [
  { id: 'postponed', label: 'تأجيل', needsNext: true, nextLabel: 'اتأجلت لجلسة' },
  { id: 'reserved', label: 'حجز للحكم', needsNext: true, nextLabel: 'جلسة النطق بالحكم' },
  { id: 'judgment', label: 'حكم', needsNext: false },
  { id: 'other', label: 'قرار تاني', needsNext: false },
];
export const DECISION_IDS = DECISION_TYPES.map(d => d.id);
export const decisionType = id => DECISION_TYPES.find(d => d.id === id) || null;

const isISO = v => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v + 'T00:00:00Z'));

/**
 * يتأكد من القرار قبل الحفظ. التأجيل والحجز لازم ليهم تاريخ جاي بعد تاريخ الجلسة.
 * @returns {{ ok: true, type, notes, next_date, next_time } | { ok: false, error }}
 */
export function checkDecision(b, sessionDate) {
  const t = decisionType(b?.type);
  if (!t) return { ok: false, error: 'اختار القرار' };
  const notes = typeof b.notes === 'string' ? b.notes.trim().slice(0, 2000) : '';
  const next_date = b.next_date || null;
  const next_time = b.next_time || null;
  if (next_time && !/^([01]\d|2[0-3]):[0-5]\d$/.test(next_time)) return { ok: false, error: 'وقت الجلسة الجاية غلط — اكتبه بالشكل 10:30' };
  if (t.needsNext) {
    if (!isISO(next_date)) return { ok: false, error: `اكتب تاريخ ${t.nextLabel}` };
    if (sessionDate && next_date <= sessionDate) return { ok: false, error: 'تاريخ الجلسة الجاية لازم يكون بعد تاريخ الجلسة دي' };
  } else if (next_date && !isISO(next_date)) return { ok: false, error: 'تاريخ الجلسة الجاية غلط' };
  return { ok: true, type: t.id, notes, next_date: t.needsNext || next_date ? next_date : null, next_time };
}

/** نص القرار اللي بيتكتب في ملاحظات الجلسة (نفس الخانة اللي المكاتب بتكتب فيها القرار دلوقتي) */
export function decisionNote(d) {
  const t = decisionType(d.type);
  const head = t.needsNext ? `${t.label} لجلسة ${d.next_date}` : t.label;
  return d.notes ? `${head} — ${d.notes}` : head;
}

/** تجميع جلسات اليوم بالمحكمة (والدائرة جوه اسم المحكمة)، ومرتبة بالساعة */
export function groupRoll(sessions) {
  const map = new Map();
  for (const s of sessions || []) {
    const k = (s.court || '').trim() || 'من غير محكمة';
    if (!map.has(k)) map.set(k, []);
    map.get(k).push(s);
  }
  const byTime = (a, b) => (a.session_time || '99') < (b.session_time || '99') ? -1 : (a.session_time || '99') > (b.session_time || '99') ? 1 : 0;
  return [...map.entries()]
    .sort((a, b) => a[0].localeCompare(b[0], 'ar'))
    .map(([court, list]) => ({ court, sessions: [...list].sort(byTime) }));
}

/** الرول كنص (واتساب / نسخ) */
export function rollText(date, groups, officeName = '') {
  const lines = [`📅 رول جلسات ${date}${officeName ? ' — ' + officeName : ''}`];
  let n = 0;
  for (const g of groups) {
    lines.push('', `🏛️ ${g.court}`);
    for (const s of g.sessions) {
      n++;
      lines.push(`${n}) ${s.case_number || 'قضية #' + s.case_id}${s.session_time ? ' · الساعة ' + s.session_time : ''}${s.client_name ? ' · ' + s.client_name : ''}${s.opponent_name ? ' ضد ' + s.opponent_name : ''}${s.lawyers ? ' · المحامي: ' + s.lawyers : ''}`);
      if (s.last_decision) lines.push(`   آخر قرار: ${s.last_decision}`);
    }
  }
  if (!n) lines.push('', 'مفيش جلسات.');
  return lines.join('\n');
}

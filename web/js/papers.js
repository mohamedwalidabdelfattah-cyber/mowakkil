// web/js/papers.js
// التوكيلات وملفات التنفيذ وأوراق المحضرين — منطق صافي (من غير DOM)، بيتختبر في tests/papers.test.js
// والسيرفر بيستخدم نفس القوايم عشان يتحقق من اللي بيتبعت.

export const POA_TYPES = [
  { id: 'cases', label: 'عام في القضايا' },
  { id: 'general', label: 'عام' },
  { id: 'special', label: 'خاص' },
];
export const POA_REMINDER_DAYS = [30, 7, 1, 0];
export const POA_SOON_DAYS = 30;

export const EXEC_STAGES = [
  { id: 'opened', label: 'فتح ملف التنفيذ' },
  { id: 'served', label: 'إعلان السند التنفيذي' },
  { id: 'seizure', label: 'حجز' },
  { id: 'sale', label: 'بيع / تحصيل' },
  { id: 'done', label: 'خلص التنفيذ' },
];

export const PAPER_TYPES = [
  { id: 'petition', label: 'إعلان صحيفة دعوى' },
  { id: 'judgment', label: 'إعلان حكم' },
  { id: 'warning', label: 'إنذار' },
  { id: 'execution', label: 'إعلان تنفيذي' },
  { id: 'other', label: 'ورقة تانية' },
];
export const PAPER_STATUS = [
  { id: 'sent', label: 'عند المحضرين' },
  { id: 'served', label: 'اتعلنت' },
  { id: 'returned', label: 'رجعت من غير إعلان' },
];
// الورقة لو فضلت عند المحضرين أكتر من كده بتظهر «محتاجة متابعة»
export const PAPER_FOLLOWUP_DAYS = 14;

const ids = list => list.map(x => x.id);
export const POA_TYPE_IDS = ids(POA_TYPES);
export const EXEC_STAGE_IDS = ids(EXEC_STAGES);
export const PAPER_TYPE_IDS = ids(PAPER_TYPES);
export const PAPER_STATUS_IDS = ids(PAPER_STATUS);
export const labelOf = (list, id) => list.find(x => x.id === id)?.label || '';

const dayNum = iso => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / 86400000;
export const daysBetween = (from, to) => Math.round(dayNum(String(to).slice(0, 10)) - dayNum(String(from).slice(0, 10)));
export const isISODate = v => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v + 'T00:00:00Z'));

/**
 * حالة التوكيل: revoked (اتلغى) | expired (انتهى) | soon (بيخلص خلال 30 يوم) | valid (ساري، أو مالوش تاريخ انتهاء)
 * @returns {{ id, left: number|null }}
 */
export function poaStatus(p, today) {
  if (p?.revoked_at || Number(p?.revoked) > 0) return { id: 'revoked', left: null };
  if (!p?.expiry_date) return { id: 'valid', left: null };
  const left = daysBetween(today, p.expiry_date);
  if (left < 0) return { id: 'expired', left };
  if (left <= POA_SOON_DAYS) return { id: 'soon', left };
  return { id: 'valid', left };
}
export const POA_STATUS_LABEL = { valid: 'ساري', soon: 'بيخلص قريب', expired: 'منتهي', revoked: 'اتلغى' };

/**
 * تحذير لما تتفتح قضية لموكل: بس لو الموكل ليه توكيلات متسجلة وكلها منتهية أو ملغية.
 * (موكل مالوش توكيلات متسجلة = مفيش تحذير، عشان المكاتب اللي مش بتسجل التوكيلات ما يظهرلهاش حاجة)
 */
export function poaWarning(poas, today, clientName = '') {
  const list = (poas || []).filter(p => !p.deleted_at);
  if (!list.length) return null;
  if (list.some(p => ['valid', 'soon'].includes(poaStatus(p, today).id))) return null;
  return `توكيلات الموكل${clientName ? ' «' + clientName + '»' : ''} المتسجلة كلها منتهية أو ملغية — جدّد التوكيل قبل ما تحضر في القضية`;
}

/** الورقة محتاجة متابعة؟ (لسه عند المحضرين وبقالها أكتر من 14 يوم، أو رجعت من غير إعلان) */
export function paperNeedsFollowup(p, today) {
  if (p.status === 'returned') return true;
  if (p.status !== 'sent' || !p.sent_date) return false;
  return daysBetween(p.sent_date, today) > PAPER_FOLLOWUP_DAYS;
}

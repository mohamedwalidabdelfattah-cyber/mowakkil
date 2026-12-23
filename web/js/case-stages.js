// web/js/case-stages.js
// مراحل القضية (لوحة المراحل) + الفلاتر الذكية. منطق صافي (من غير DOM) — بيتختبر في tests/case-stages.test.js،
// والسيرفر بيستخدم نفس القايمة عشان يتحقق من المرحلة اللي بتتبعت.

export const STAGES = [
  { id: 'prep', label: 'تحضير', icon: '📝', hint: 'لسه ما اترفعتش أو مفيش جلسات' },
  { id: 'active', label: 'متداولة', icon: '⚖️', hint: 'ليها جلسات' },
  { id: 'judgment', label: 'حكم', icon: '👨‍⚖️', hint: 'صدر حكم وميعاد الطعن شغال' },
  { id: 'appeal', label: 'طعن', icon: '⬆️', hint: 'اترفع طعن' },
  { id: 'execution', label: 'تنفيذ', icon: '🏛️', hint: 'تنفيذ الحكم' },
  { id: 'closed', label: 'منتهية', icon: '✅', hint: 'خلصت' },
];
export const STAGE_IDS = STAGES.map(s => s.id);
export const stageLabel = id => STAGES.find(s => s.id === id)?.label || '';

/**
 * المرحلة: اللي المستخدم اختارها (c.stage) ولو مش متحددة بنستنتجها من بيانات القضية:
 * مؤرشفة → منتهية، طعن اترفع → طعن، حكم ميعاده مفتوح → حكم، ليها جلسات → متداولة، غير كده → تحضير.
 * @returns {{ id, auto: boolean }}
 */
export function caseStage(c) {
  if (c && STAGE_IDS.includes(c.stage)) return { id: c.stage, auto: false };
  if (!c) return { id: 'prep', auto: true };
  if (c.status === 'مؤرشفة') return { id: 'closed', auto: true };
  if (Number(c.appeal_filed) > 0) return { id: 'appeal', auto: true };
  if (c.open_deadline) return { id: 'judgment', auto: true };
  if (c.next_session || c.last_session) return { id: 'active', auto: true };
  return { id: 'prep', auto: true };
}

const dayNum = iso => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / 86400000;
export const daysBetween = (from, to) => Math.round(dayNum(String(to).slice(0, 10)) - dayNum(String(from).slice(0, 10)));

export const STALE_DAYS = 30;
export const APPEAL_SOON_DAYS = 14;

// الفلاتر الذكية — السيرفر بيطبقها بنفس المعنى (?smart=)
export const SMART_FILTERS = [
  { id: 'stale', label: '📭 راكدة', hint: `مفيش جلسة جاية وآخر جلسة من أكتر من ${STALE_DAYS} يوم (أو مفيش جلسات خالص)` },
  { id: 'fees', label: '💰 عليها أتعاب', hint: 'فيه أتعاب مستحقة ما اتدفعتش' },
  { id: 'appeal', label: '⏳ طعن قريب', hint: `آخر ميعاد طعن خلال ${APPEAL_SOON_DAYS} يوم` },
  { id: 'mine', label: '👤 قضاياي', hint: 'القضايا اللي انت في فريقها' },
];

/** القضية راكدة؟ (مش منتهية، ومفيش جلسة جاية، وآخر جلسة قديمة أو مفيش) */
export function isStale(c, today) {
  const st = caseStage(c).id;
  if (st === 'closed' || st === 'execution' || c.status === 'مؤرشفة') return false;
  if (c.next_session) return false;
  if (!c.last_session) return true;
  return daysBetween(c.last_session, today) > STALE_DAYS;
}

export function matchesSmart(c, smart, today) {
  if (!smart) return true;
  if (smart === 'stale') return isStale(c, today);
  if (smart === 'fees') return Number(c.fees_due) > 0.004;
  if (smart === 'appeal') return !!c.open_deadline && daysBetween(today, c.open_deadline) <= APPEAL_SOON_DAYS && daysBetween(today, c.open_deadline) >= 0;
  if (smart === 'mine') return Number(c.is_mine) > 0;
  return true;
}

/** ترتيب: الجلسة الأقرب الأول، واللي مالهاش جلسة في الآخر (الأحدث إنشاءً الأول) */
export function sortByNextSession(list) {
  return [...list].sort((a, b) => {
    if (a.next_session && b.next_session) return a.next_session < b.next_session ? -1 : a.next_session > b.next_session ? 1 : 0;
    if (a.next_session) return -1;
    if (b.next_session) return 1;
    return (b.id || 0) - (a.id || 0);
  });
}

/** توزيع القضايا على أعمدة اللوحة */
export function groupByStage(list) {
  const cols = Object.fromEntries(STAGE_IDS.map(id => [id, []]));
  for (const c of list) cols[caseStage(c).id].push(c);
  return cols;
}

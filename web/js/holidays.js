// web/js/holidays.js
// العطلات المتغيرة (مصر): الأعياد الهجرية بالتقويم الهجري (أم القرى) وشم النسيم (الاتنين بعد عيد القيامة الشرقي).
// ⚠️ تقريبي: التاريخ الرسمي للأعياد الهجرية بيتحدد برؤية الهلال وعدد أيام الإجازة بقرار من الحكومة كل سنة —
// القايمة دي «اقتراح» المكتب بيراجعه ويعدّله ويضيف عليه إجازات المحاكم، وهي اللي حاسبة المواعيد بتستخدمها.
// العطلات الثابتة (7 يناير، 25 يناير، 25 أبريل، 1 مايو، 30 يونيو، 23 يوليو، 6 أكتوبر) محسوبة لوحدها في appeal-deadlines.js.

const pad = n => String(n).padStart(2, '0');
const iso = d => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;

let fmt = null;
function hijriParts(d) {
  if (!fmt) fmt = new Intl.DateTimeFormat('en-u-ca-islamic-umalqura', { year: 'numeric', month: 'numeric', day: 'numeric', timeZone: 'UTC' });
  const p = Object.fromEntries(fmt.formatToParts(d).filter(x => x.type !== 'literal').map(x => [x.type, x.value]));
  return { y: parseInt(p.year, 10), m: parseInt(p.month, 10), d: parseInt(p.day, 10) };
}

// [شهر هجري، يوم، الاسم] — الأيام المعتادة للإجازة الرسمية (الحكومة ممكن تزوّد أو تنقل)
const HIJRI = [
  [10, 1, 'عيد الفطر'], [10, 2, 'عيد الفطر (تاني يوم)'], [10, 3, 'عيد الفطر (تالت يوم)'],
  [12, 9, 'وقفة عرفات'], [12, 10, 'عيد الأضحى'], [12, 11, 'عيد الأضحى (تاني يوم)'], [12, 12, 'عيد الأضحى (تالت يوم)'],
  [1, 1, 'رأس السنة الهجرية'], [3, 12, 'المولد النبوي الشريف'],
];

/** عيد القيامة الشرقي (حساب يولياني + 13 يوم للفرق بين التقويمين، صالح من 1900 لـ 2099) */
export function orthodoxEaster(year) {
  const a = year % 4, b = year % 7, c = year % 19;
  const d = (19 * c + 15) % 30;
  const e = (2 * a + 4 * b - d + 34) % 7;
  const month = Math.floor((d + e + 114) / 31);
  const day = ((d + e + 114) % 31) + 1;
  const t = new Date(Date.UTC(year, month - 1, day));
  t.setUTCDate(t.getUTCDate() + 13);
  return iso(t);
}

/** اقتراح العطلات المتغيرة لسنة ميلادية: [{ date, label, kind, approx }] */
export function suggestHolidays(year) {
  const y = Math.floor(Number(year));
  if (!(y >= 2000 && y <= 2099)) return [];
  const out = [];
  try {
    for (let t = new Date(Date.UTC(y, 0, 1)); t.getUTCFullYear() === y; t.setUTCDate(t.getUTCDate() + 1)) {
      const h = hijriParts(t);
      const hit = HIJRI.find(([m, d]) => m === h.m && d === h.d);
      if (hit) out.push({ date: iso(t), label: hit[2], kind: 'hijri', approx: true });
    }
  } catch { /* المتصفح أو السيرفر مفيهوش التقويم الهجري → نكمّل بشم النسيم بس */ }
  const easter = new Date(orthodoxEaster(y) + 'T00:00:00Z');
  easter.setUTCDate(easter.getUTCDate() + 1);
  out.push({ date: iso(easter), label: 'شم النسيم', kind: 'official', approx: false });
  return out.sort((a, b) => (a.date < b.date ? -1 : 1));
}

export const HOLIDAY_KINDS = { official: 'عطلة رسمية', hijri: 'عيد هجري', recess: 'إجازة قضائية / عطلة محكمة', other: 'تانية' };
export const WEEKDAY_NAMES = ['الأحد', 'الاتنين', 'التلات', 'الأربع', 'الخميس', 'الجمعة', 'السبت'];

/** «5» أو «5,6» → [5] / [5,6] (الجمعة دايماً جوه) */
export function parseWeekend(v) {
  const list = String(v ?? '5').split(',').map(x => x.trim()).filter(Boolean).map(Number).filter(n => Number.isInteger(n) && n >= 0 && n <= 6);
  return [...new Set([5, ...list])].sort((a, b) => a - b);
}

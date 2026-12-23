// web/js/ics.js
// بناء ملف تقويم (iCalendar / ICS) — بيستخدمه رابط الاشتراك في السيرفر (worker/routes/calendar-feed.js)
// وزرار «📅 أضف للتقويم» في الشاشات (تنزيل ملف .ics لميعاد واحد). من غير أي مكتبة.

const pad = n => String(n).padStart(2, '0');
const enc = new TextEncoder();

/** تهريب النص حسب RFC 5545 */
export function icsText(s) {
  return String(s ?? '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
}

/** تقسيم السطر على 75 بايت (UTF-8) من غير ما نقطع حرف عربي في النص */
export function foldLine(line) {
  if (enc.encode(line).length <= 75) return line;
  const out = [];
  let cur = '';
  let len = 0;
  for (const ch of line) {
    const b = enc.encode(ch).length;
    if (len + b > (out.length ? 74 : 75)) { out.push(cur); cur = ''; len = 0; }
    cur += ch; len += b;
  }
  if (cur) out.push(cur);
  return out.join('\r\n ');
}

const ymd = iso => iso.replace(/-/g, '');
function nextDay(iso) {
  const d = new Date(iso + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}
const stamp = (d = new Date()) => `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`;

/** وقت محلي (القاهرة أو الرياض) → UTC (بيحسب التوقيت الصيفي من Intl) */
export function localToUtc(dateIso, time, timeZone = 'Africa/Cairo') {
  const [h, m] = String(time).split(':').map(Number);
  const guess = Date.UTC(...dateIso.split('-').map((v, i) => (i === 1 ? Number(v) - 1 : Number(v))), h || 0, m || 0);
  const f = new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' });
  const p = Object.fromEntries(f.formatToParts(new Date(guess)).filter(x => x.type !== 'literal').map(x => [x.type, Number(x.value)]));
  const asLocal = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute);
  return new Date(guess - (asLocal - guess));
}

/**
 * event: { uid, date: 'YYYY-MM-DD', time?: 'HH:MM', minutes?: 60, title, description?, location?, alarms?: [أيام قبل] }
 * المواعيد من غير وقت بتبقى «طول اليوم»، والتنبيه بيرن 9 الصبح قبلها بالأيام المطلوبة.
 */
export function icsEvent(ev, { timeZone = 'Africa/Cairo', now = new Date() } = {}) {
  const L = ['BEGIN:VEVENT', `UID:${ev.uid}`, `DTSTAMP:${stamp(now)}`];
  if (ev.time && /^\d{1,2}:\d{2}/.test(ev.time)) {
    const start = localToUtc(ev.date, ev.time, timeZone);
    const end = new Date(start.getTime() + (ev.minutes || 60) * 60000);
    L.push(`DTSTART:${stamp(start)}`, `DTEND:${stamp(end)}`);
  } else {
    L.push(`DTSTART;VALUE=DATE:${ymd(ev.date)}`, `DTEND;VALUE=DATE:${ymd(nextDay(ev.date))}`, 'TRANSP:TRANSPARENT');
  }
  L.push(`SUMMARY:${icsText(ev.title)}`);
  if (ev.description) L.push(`DESCRIPTION:${icsText(ev.description)}`);
  if (ev.location) L.push(`LOCATION:${icsText(ev.location)}`);
  for (const n of ev.alarms || []) {
    // طول اليوم: قبل البداية (12 بالليل) بـ n يوم ناقص 9 ساعات = 9 الصبح؛ بوقت: قبلها بـ n يوم (أو ساعة لو 0)
    const trig = ev.time ? (n > 0 ? `-P${n}D` : '-PT1H') : (n > 1 ? `-P${n - 1}DT15H` : n === 1 ? '-PT15H' : 'PT9H');
    L.push('BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${icsText(ev.title)}`, `TRIGGER:${trig}`, 'END:VALARM');
  }
  L.push('END:VEVENT');
  return L;
}

export function icsCalendar(events, { name = 'مُوكِّل', timeZone = 'Africa/Cairo', now = new Date() } = {}) {
  const L = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Mowakkil//Calendar//AR', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    `X-WR-CALNAME:${icsText(name)}`, `X-WR-TIMEZONE:${timeZone}`, 'REFRESH-INTERVAL;VALUE=DURATION:PT6H', 'X-PUBLISHED-TTL:PT6H'];
  for (const ev of events) L.push(...icsEvent(ev, { timeZone, now }));
  L.push('END:VCALENDAR');
  return L.map(foldLine).join('\r\n') + '\r\n';
}

/** تنزيل ملف .ics لميعاد واحد (في المتصفح بس) */
export function downloadIcs(ev, filename = 'mowakkil.ics') {
  const blob = new Blob([icsCalendar([ev])], { type: 'text/calendar;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}

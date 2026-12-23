// tests/calendar.test.js — العطلات (الهجري التقريبي وشم النسيم وإعداد السبت) + ملف التقويم ICS + رابط الاشتراك وأمانه
import { describe, it, expect, beforeEach } from 'vitest';
import { env, SELF } from './setup.js';
import { suggestHolidays, orthodoxEaster, parseWeekend } from '../web/js/holidays.js';
import { computeDeadline, holidayReason } from '../web/js/appeal-deadlines.js';
import { icsCalendar, foldLine, icsText, localToUtc } from '../web/js/ics.js';

describe('العطلات', () => {
  it('شم النسيم = الاتنين بعد عيد القيامة الشرقي', () => {
    expect(orthodoxEaster(2025)).toBe('2025-04-20');
    expect(orthodoxEaster(2026)).toBe('2026-04-12');
    expect(orthodoxEaster(2027)).toBe('2027-05-02');
    expect(suggestHolidays(2026).find(h => h.label === 'شم النسيم').date).toBe('2026-04-13');
  });

  it('الأعياد الهجرية متعلّم عليها «تقريبي»', () => {
    const list = suggestHolidays(2026);
    const fitr = list.find(h => h.label === 'عيد الفطر');
    expect(fitr).toBeTruthy();
    expect(fitr.approx).toBe(true);
    expect(fitr.date >= '2026-03-18' && fitr.date <= '2026-03-22').toBe(true);
    expect(list.some(h => h.label === 'عيد الأضحى')).toBe(true);
    expect(suggestHolidays(1990)).toEqual([]);
  });

  it('الإجازة الأسبوعية: الجمعة دايماً، والسبت لو المكتب اختاره', () => {
    expect(parseWeekend('')).toEqual([5]);
    expect(parseWeekend('6')).toEqual([5, 6]);
    expect(parseWeekend('5,6,9,x')).toEqual([5, 6]);
    expect(holidayReason('2026-01-03')).toBe(null); // سبت
    expect(holidayReason('2026-01-03', [], [5, 6])).toContain('السبت');
    // 2025-11-23 + 40 = جمعة 2026-01-02 → السبت؛ ولو السبت إجازة → الأحد
    expect(computeDeadline({ type: 'appeal', startDate: '2025-11-23' }).deadline).toBe('2026-01-03');
    const sat = computeDeadline({ type: 'appeal', startDate: '2025-11-23', weekend: [5, 6] });
    expect(sat.deadline).toBe('2026-01-04');
    expect(sat.warnings.some(w => w.includes('السبت'))).toBe(true);
  });

  it('قايمة عطلات المكتب بتمد الميعاد وبتظهر باسمها في الخطوات', () => {
    const r = computeDeadline({ type: 'appeal', startDate: '2026-02-09', officeHolidays: [{ date: '2026-03-21', label: 'عيد الفطر' }] });
    expect(r.rawDeadline).toBe('2026-03-21');
    expect(r.deadline).toBe('2026-03-22');
    expect(r.steps.some(s => s.includes('عيد الفطر'))).toBe(true);
  });
});

describe('ملف التقويم ICS', () => {
  it('تهريب النص وتقسيم السطور من غير ما يتقطع حرف', () => {
    expect(icsText('أ,ب;ج\nد')).toBe('أ\\,ب\\;ج\\nد');
    const long = 'SUMMARY:' + 'جلسة '.repeat(40);
    const folded = foldLine(long);
    for (const l of folded.split('\r\n')) expect(new TextEncoder().encode(l).length).toBeLessThanOrEqual(75);
    expect(folded.split('\r\n').map((l, i) => (i ? l.slice(1) : l)).join('')).toBe(long);
  });

  it('مواعيد طول اليوم بتنبيهات، والجلسات بالوقت بتوقيت القاهرة (صيفي وشتوي)', () => {
    expect(localToUtc('2026-01-05', '09:30').toISOString()).toBe('2026-01-05T07:30:00.000Z');
    expect(localToUtc('2026-07-05', '09:30').toISOString()).toBe('2026-07-05T06:30:00.000Z');
    const ics = icsCalendar([
      { uid: 'a@m', date: '2026-02-10', title: 'آخر ميعاد', alarms: [7, 1] },
      { uid: 'b@m', date: '2026-01-05', time: '09:30', title: 'جلسة', alarms: [1] },
    ]);
    expect(ics.startsWith('BEGIN:VCALENDAR\r\n')).toBe(true);
    expect(ics).toContain('DTSTART;VALUE=DATE:20260210');
    expect(ics).toContain('DTEND;VALUE=DATE:20260211');
    expect(ics).toContain('TRIGGER:-P6DT15H');
    expect(ics).toContain('TRIGGER:-PT15H');
    expect(ics).toContain('DTSTART:20260105T073000Z');
    expect(ics.trim().endsWith('END:VCALENDAR')).toBe(true);
  });
});

// ------------------------------------------------------------------ API
const SETUP_KEY = 'test-setup-key';
async function makeOffice() {
  const r = await SELF.fetch('https://x/api/auth/setup', {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-setup-key': SETUP_KEY },
    body: JSON.stringify({ office_name: 'مكتب التقويم', email: 'c@test.com', password: 'password123' }),
  });
  const d = await r.json();
  await env.DB.prepare(`INSERT OR REPLACE INTO subscriptions (office_id, plan, status) VALUES (?, 'pro', 'active')`).bind(d.office_id).run();
  const login = await SELF.fetch('https://x/api/auth/login', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'c@test.com', password: 'password123' }),
  });
  return { office_id: d.office_id, token: (await login.json()).token };
}
const api = (token, method, path, body) => SELF.fetch('https://x' + path, {
  method, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token }, body: body ? JSON.stringify(body) : undefined,
});

describe('العطلات والتقويم في الـ API', () => {
  beforeEach(() => { env.SETUP_KEY = SETUP_KEY; env.JWT_SECRET = 'test-jwt-secret'; });

  it('عطلات المكتب والسبت بيأثروا على ميعاد الطعن اللي السيرفر بيحسبه', async () => {
    const o = await makeOffice();
    const c = await (await api(o.token, 'POST', '/api/cases', { case_number: '9 لسنة 2026' })).json();
    const sug = await (await api(o.token, 'POST', '/api/holidays/suggest', { year: 2026 })).json();
    expect(sug.added).toBeGreaterThan(5);
    expect((await (await api(o.token, 'POST', '/api/holidays/suggest', { year: 2026 })).json()).added).toBe(0); // مفيش تكرار
    expect((await api(o.token, 'POST', '/api/holidays', { date: '2026-01-03', label: 'إجازة قضائية', kind: 'recess' })).status).toBe(201);
    const list = await (await api(o.token, 'GET', '/api/holidays')).json();
    expect(list.weekend).toEqual([5]);
    expect(list.holidays.some(h => h.label === 'شم النسيم')).toBe(true);
    // 2025-11-23 + 40 = جمعة → السبت 3 يناير إجازة قضائية مضافة → الأحد
    const j = await (await api(o.token, 'POST', '/api/judgments', { case_id: c.id, appeal_type: 'appeal', judgment_date: '2025-11-23' })).json();
    expect(j.deadline).toBe('2026-01-04');
    expect((await (await api(o.token, 'PATCH', '/api/holidays/weekend', { weekend: [5, 6] })).json()).weekend).toEqual([5, 6]);
    const hid = list.holidays.find(h => h.date === '2026-01-03').id;
    expect((await api(o.token, 'DELETE', `/api/holidays/${hid}`)).status).toBe(200);
    const j2 = await (await api(o.token, 'POST', '/api/judgments', { case_id: c.id, appeal_type: 'appeal', judgment_date: '2025-11-23' })).json();
    expect(j2.deadline).toBe('2026-01-04'); // السبت بقى إجازة أسبوعية
  });

  it('رابط التقويم: بيظهر مرة، فيه مواعيد المستخدم، إخفاء الأسماء، التجديد بيلغي القديم، والرابط الغلط 404', async () => {
    const o = await makeOffice();
    const cl = await (await api(o.token, 'POST', '/api/clients', { name: 'سري جداً', phone: '01033334444' })).json();
    const c = await (await api(o.token, 'POST', '/api/cases', { case_number: '12 لسنة 2026', client_id: cl.id, court: 'الجيزة' })).json();
    const soon = new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10);
    await env.DB.prepare('INSERT INTO sessions (case_id, session_date, session_time) VALUES (?,?,?)').bind(c.id, soon, '10:00').run();
    await api(o.token, 'POST', '/api/judgments', { case_id: c.id, appeal_type: 'appeal', judgment_date: soon });
    await api(o.token, 'POST', '/api/tasks', { title: 'مذكرة دفاع', due_date: soon });

    expect((await (await api(o.token, 'GET', '/api/calendar-feed')).json()).active).toBe(false);
    const made = await (await api(o.token, 'POST', '/api/calendar-feed', {})).json();
    expect(made.url).toMatch(/\/api\/public\/calendar\/[A-Za-z0-9_-]{40,}\.ics$/);
    expect(made.hide_clients).toBe(true);
    const st = await (await api(o.token, 'GET', '/api/calendar-feed')).json();
    expect(st.active).toBe(true);
    expect(JSON.stringify(st)).not.toContain('.ics'); // الرابط مش بيرجع تاني
    // التوكن نفسه مش متخزن — البصمة بس
    const stored = await env.DB.prepare('SELECT token_hash FROM calendar_feeds WHERE revoked_at IS NULL').first();
    expect(made.url).not.toContain(stored.token_hash);

    const path = new URL(made.url).pathname;
    const r = await SELF.fetch('https://x' + path);
    expect(r.status).toBe(200);
    expect(r.headers.get('content-type')).toContain('text/calendar');
    const ics = await r.text();
    expect(ics).toContain('جلسة قضية 12 لسنة 2026');
    const unfolded = ics.replace(/\r\n /g, '');
    expect(unfolded).toContain('UID:judgment-');
    expect(unfolded).toContain('مذكرة دفاع');
    // مهمة «آخر ميعاد» المربوطة بالحكم مش متكررة جنب ميعاد الحكم نفسه
    expect(unfolded.split('\r\n').filter(l => l.startsWith('SUMMARY:') && l.includes('آخر ميعاد الاستئناف')).length).toBe(1);
    expect(ics).not.toContain('سري جداً');

    await api(o.token, 'PATCH', '/api/calendar-feed', { hide_clients: false });
    expect(await (await SELF.fetch('https://x' + path)).text()).toContain('سري جداً');

    const again = await (await api(o.token, 'POST', '/api/calendar-feed', {})).json();
    expect((await SELF.fetch('https://x' + path)).status).toBe(404);
    expect((await SELF.fetch('https://x' + new URL(again.url).pathname)).status).toBe(200);
    expect((await SELF.fetch('https://x/api/public/calendar/' + 'A'.repeat(43) + '.ics')).status).toBe(404);

    await api(o.token, 'DELETE', '/api/calendar-feed');
    expect((await SELF.fetch('https://x' + new URL(again.url).pathname)).status).toBe(404);
    expect((await SELF.fetch('https://x/api/calendar-feed')).status).toBe(401);
  });
});

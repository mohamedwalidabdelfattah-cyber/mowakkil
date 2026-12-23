// tests/roll.test.js — الرول اليومي و«سجّل القرار»
import { describe, it, expect, beforeEach } from 'vitest';
import { env, SELF } from './setup.js';
import { checkDecision, decisionNote, groupRoll, rollText } from '../web/js/roll.js';

describe('منطق الرول والقرار', () => {
  it('التأجيل والحجز لازم ليهم تاريخ بعد الجلسة', () => {
    expect(checkDecision({ type: 'x' }, '2026-12-23').ok).toBe(false);
    expect(checkDecision({ type: 'postponed' }, '2026-12-23').ok).toBe(false);
    expect(checkDecision({ type: 'postponed', next_date: '2026-12-23' }, '2026-12-23').ok).toBe(false);
    expect(checkDecision({ type: 'reserved', next_date: '2027-01-10', next_time: '25:00' }, '2026-12-23').ok).toBe(false);
    const d = checkDecision({ type: 'postponed', next_date: '2027-01-10', notes: ' للإعلان ' }, '2026-12-23');
    expect(d).toMatchObject({ ok: true, next_date: '2027-01-10', notes: 'للإعلان' });
    expect(decisionNote(d)).toBe('تأجيل لجلسة 2027-01-10 — للإعلان');
    expect(decisionNote(checkDecision({ type: 'judgment' }, '2026-12-23'))).toBe('حكم');
  });
  it('التجميع بالمحكمة والترتيب بالساعة والنص', () => {
    const g = groupRoll([
      { id: 1, court: 'ب', session_time: '11:00', case_number: '2' },
      { id: 2, court: 'ب', session_time: '09:00', case_number: '1' },
      { id: 3, court: '', case_number: '3' },
    ]);
    expect(g.map(x => x.court)).toEqual(['ب', 'من غير محكمة']);
    expect(g[0].sessions.map(s => s.id)).toEqual([2, 1]);
    const t = rollText('2026-12-24', g);
    expect(t).toContain('1) 1 · الساعة 09:00');
    expect(t).toContain('🏛️ من غير محكمة');
    expect(rollText('2026-12-24', [])).toContain('مفيش جلسات');
  });
});

const SETUP_KEY = 'test-setup-key';
async function makeOffice() {
  const r = await SELF.fetch('https://x/api/auth/setup', {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-setup-key': SETUP_KEY },
    body: JSON.stringify({ office_name: 'مكتب الرول', email: 'r@test.com', password: 'password123' }),
  });
  const d = await r.json();
  await env.DB.prepare(`INSERT OR REPLACE INTO subscriptions (office_id, plan, status) VALUES (?, 'pro', 'active')`).bind(d.office_id).run();
  const login = await SELF.fetch('https://x/api/auth/login', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'r@test.com', password: 'password123' }),
  });
  return { office_id: d.office_id, token: (await login.json()).token };
}
const api = (token, method, path, body) => SELF.fetch('https://x' + path, {
  method, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token }, body: body ? JSON.stringify(body) : undefined,
});

describe('الرول والقرار في الـ API', () => {
  beforeEach(() => { env.SETUP_KEY = SETUP_KEY; env.JWT_SECRET = 'test-jwt-secret'; });

  it('رول يوم، وتسجيل قرار تأجيل بيعمل الجلسة الجاية مرة واحدة، والمكتب التاني ما يوصلش', async () => {
    const o = await makeOffice();
    const c = (await (await api(o.token, 'POST', '/api/cases', { case_number: '5 لسنة 2026', court: 'محكمة الجيزة — الدائرة 3', opponent_name: 'شركة س' })).json()).id;
    await env.DB.prepare(`INSERT INTO sessions (case_id, session_date, notes) VALUES (?, '2026-11-01', 'للإعلان')`).bind(c).run();
    const s = (await (await api(o.token, 'POST', '/api/sessions', { case_id: c, session_date: '2026-12-01', session_time: '10:00' })).json()).id;

    const roll = await (await api(o.token, 'GET', '/api/sessions/roll?date=2026-12-01')).json();
    expect(roll.date).toBe('2026-12-01');
    expect(roll.sessions).toHaveLength(1);
    expect(roll.sessions[0]).toMatchObject({ id: s, court: 'محكمة الجيزة — الدائرة 3', opponent_name: 'شركة س', last_decision: 'للإعلان', decision_type: null });
    expect((await (await api(o.token, 'GET', '/api/sessions/roll')).json()).date).toBeTruthy(); // الافتراضي بكرة

    expect((await api(o.token, 'POST', `/api/sessions/${s}/decision`, { type: 'postponed' })).status).toBe(400);
    let r = await (await api(o.token, 'POST', `/api/sessions/${s}/decision`, { type: 'postponed', next_date: '2027-01-05', notes: 'لتقديم مستندات' })).json();
    expect(r.notes).toBe('تأجيل لجلسة 2027-01-05 — لتقديم مستندات');
    const next = await env.DB.prepare('SELECT session_time FROM sessions WHERE id = ?').bind(r.next_session_id).first();
    expect(next.session_time).toBe('10:00');
    // تعديل القرار لنفس التاريخ ما يعملش جلسة مكررة
    r = await (await api(o.token, 'POST', `/api/sessions/${s}/decision`, { type: 'reserved', next_date: '2027-01-05' })).json();
    expect((await env.DB.prepare(`SELECT COUNT(*) n FROM sessions WHERE case_id = ? AND session_date = '2027-01-05'`).bind(c).first()).n).toBe(1);
    const row = await env.DB.prepare('SELECT notes, decision_type FROM sessions WHERE id = ?').bind(s).first();
    expect(row).toEqual({ notes: 'حجز للحكم لجلسة 2027-01-05', decision_type: 'reserved' });

    await env.DB.prepare(`INSERT INTO offices (id, name) VALUES (99004, 'مكتب تاني')`).run();
    const oc = (await env.DB.prepare(`INSERT INTO cases (office_id, case_number) VALUES (99004, 'x')`).run()).meta.last_row_id;
    const os = (await env.DB.prepare(`INSERT INTO sessions (case_id, session_date) VALUES (?, '2026-12-01')`).bind(oc).run()).meta.last_row_id;
    expect((await api(o.token, 'POST', `/api/sessions/${os}/decision`, { type: 'judgment' })).status).toBe(404);
    expect((await (await api(o.token, 'GET', '/api/sessions/roll?date=2026-12-01')).json()).sessions).toHaveLength(1);
    expect((await SELF.fetch('https://x/api/sessions/roll')).status).toBe(401);
  }, 30000);
});

// tests/audit3.test.js
// الفحص التالت 2026-12-20: أخطاء 1 لـ 8 في docs/AUDIT-3-FULL-2026-12-20.md
import { describe, it, expect, beforeEach } from 'vitest';
import { env, SELF } from './setup.js';
import { localDay, addDays } from '../worker/lib/today.js';
import { aiUserError } from '../worker/lib/ai-errors.js';
import { clearAccessCache } from '../worker/lib/permissions.js';

const SETUP_KEY = 'test-setup-key';

async function loginRaw(email, password = 'password123') {
  const r = await SELF.fetch('https://x/api/auth/login', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  let data = null; try { data = await r.json(); } catch {}
  return { status: r.status, data };
}
const login = async (email, pw) => (await loginRaw(email, pw)).data?.token;

async function officeA() {
  const r = await SELF.fetch('https://x/api/auth/setup', {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-setup-key': SETUP_KEY },
    body: JSON.stringify({ office_name: 'A', email: 'a@a.com', password: 'password123' }),
  });
  const d = await r.json();
  await env.DB.prepare(`INSERT OR REPLACE INTO subscriptions (office_id, plan, status) VALUES (?, 'pro', 'active')`).bind(d.office_id).run();
  return { office_id: d.office_id, token: await login('a@a.com') };
}

async function addUser(officeId, email, role, scope = 'all') {
  const { hashPassword } = await import('../worker/lib/crypto.js');
  const { hash, salt } = await hashPassword('password123');
  const r = await env.DB.prepare(`INSERT INTO users (office_id, email, password_hash, salt, role, scope) VALUES (?,?,?,?,?,?)`)
    .bind(officeId, email, hash, salt, role, scope).run();
  return { id: r.meta.last_row_id, token: await login(email) };
}

function api(token) {
  return async (method, path, body) => {
    const r = await SELF.fetch('https://x' + path, {
      method, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token },
      body: body ? JSON.stringify(body) : undefined,
    });
    let data = null;
    try { data = await r.json(); } catch {}
    return { status: r.status, data };
  };
}

async function publicCall(method, path, body) {
  const r = await SELF.fetch('https://x' + path, {
    method, headers: { 'content-type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  let data = null; try { data = await r.json(); } catch {}
  return { status: r.status, data };
}

beforeEach(() => { env.SETUP_KEY = SETUP_KEY; });

describe('audit 3', () => {
  it('1. a lawyer limited to assigned cases sees only those clients, and nobody without finance access sees client money', async () => {
    const A = await officeA();
    const own = api(A.token);
    const c1 = (await own('POST', '/api/clients', { name: 'موكل مكلف', phone: '01011110001' })).data.id;
    const c2 = (await own('POST', '/api/clients', { name: 'موكل تاني', phone: '01011110002' })).data.id;
    const k1 = (await own('POST', '/api/cases', { client_id: c1, case_number: '1/2026', court: 'x' })).data.id;
    await own('POST', '/api/cases', { client_id: c2, case_number: '2/2026', court: 'x' });
    const fee = (await own('POST', '/api/fees', { client_id: c1, case_id: k1, amount_due: 1000 })).data.id;
    await own('POST', '/api/payments', { fee_id: fee, amount: 300, payment_date: localDay() });

    const L = await addUser(A.office_id, 'l@a.com', 'lawyer', 'assigned');
    await env.DB.prepare(`INSERT INTO case_members (office_id, case_id, user_id) VALUES (?,?,?)`).bind(A.office_id, k1, L.id).run();
    clearAccessCache(L.id); // كاش الصلاحيات في الذاكرة ممكن يكون فيه نفس رقم المستخدم من اختبار تاني
    const law = api(L.token);

    const list = await law('GET', '/api/clients');
    expect(list.status).toBe(200);
    expect(list.data.map(c => c.id)).toEqual([c1]);
    expect((await law('GET', `/api/clients/${c2}/profile`)).status).toBe(404);
    expect((await law('PATCH', `/api/clients/${c2}`, { name: 'x' })).status).toBe(404);

    const p = await law('GET', `/api/clients/${c1}/profile`);
    expect(p.status).toBe(200);
    expect(p.data.cases.map(c => c.id)).toEqual([k1]);
    expect(p.data.fees).toEqual([]);
    expect(p.data.payments).toEqual([]);
    expect(p.data.stats.total_fees).toBe(0);
    expect(p.data.hidden.fees).toBe(true);

    // عميل الموكل الجديد اللي المحامي نفسه ضافه بيظهرله
    const mine = (await law('POST', '/api/clients', { name: 'موكل المحامي', phone: '01011110003' })).data.id;
    expect((await law('GET', '/api/clients')).data.map(c => c.id).sort()).toEqual([c1, mine].sort());

    // المالك بيشوف كله والفلوس
    const po = await own('GET', `/api/clients/${c1}/profile`);
    expect(po.data.fees.length).toBe(1);
    expect(po.data.stats.total_paid).toBe(300);
    expect((await own('GET', '/api/clients')).data.length).toBe(3);
  });

  it('2. portal codes are random, expire, and wrong codes are rate limited', async () => {
    const A = await officeA();
    const own = api(A.token);
    const c = (await own('POST', '/api/clients', { name: 'موكل بوابة', phone: '01011110009' })).data.id;
    const inv = await own('POST', '/api/clients/invite', { client_id: c });
    expect(inv.status).toBe(201);
    const row = await env.DB.prepare(`SELECT invite_code, invite_expires_at FROM client_users WHERE client_id = ?`).bind(c).first();
    expect(row.invite_code).toMatch(/^[A-Z2-9]{8}$/);
    const days = (new Date(row.invite_expires_at) - Date.now()) / 86400000;
    expect(days).toBeGreaterThan(29);
    expect(days).toBeLessThanOrEqual(30);

    expect((await publicCall('POST', '/api/client-portal/quick-login', { code: row.invite_code })).status).toBe(200);
    await env.DB.prepare(`UPDATE client_users SET invite_expires_at = ? WHERE client_id = ?`).bind('2020-01-01T00:00:00.000Z', c).run();
    expect((await publicCall('POST', '/api/client-portal/quick-login', { code: row.invite_code })).status).toBe(410);

    let limited = false;
    for (let i = 0; i < 12; i++) {
      const r = await publicCall('POST', '/api/client-portal/quick-login', { code: 'ZZZZZZ' + i });
      if (r.status === 429) { limited = true; break; }
    }
    expect(limited).toBe(true);
  });

  it('3. impossible dates and times are refused for sessions, tasks and events', async () => {
    const A = await officeA();
    const own = api(A.token);
    const c = (await own('POST', '/api/clients', { name: 'م', phone: '01011110010' })).data.id;
    const k = (await own('POST', '/api/cases', { client_id: c, case_number: '3/2026', court: 'x' })).data.id;
    expect((await own('POST', '/api/sessions', { case_id: k, session_date: '2026-02-30' })).status).toBe(400);
    expect((await own('POST', '/api/sessions', { case_id: k, session_date: '2026-03-01', session_time: '25:99' })).status).toBe(400);
    const s = await own('POST', '/api/sessions', { case_id: k, session_date: '2026-03-01', session_time: '10:30' });
    expect(s.status).toBe(201);
    expect((await own('PATCH', `/api/sessions/${s.data.id}`, { session_date: '2026-13-01' })).status).toBe(400);
    expect((await own('POST', '/api/tasks', { title: 'مهمة', due_date: 'غلط' })).status).toBe(400);
    const t = await own('POST', '/api/tasks', { title: 'مهمة', due_date: '2026-03-02' });
    expect(t.status).toBe(201);
    expect((await own('PATCH', `/api/tasks/${t.data.id}`, { due_date: '2026-02-31' })).status).toBe(400);
    expect((await own('POST', '/api/calendar/events', { type: 'event', kind: 'meeting', title: 'x', date: '2026-03-03', start_time: '15:00', end_time: '09:00' })).status).toBe(400);
    expect((await own('POST', '/api/calendar/events', { type: 'event', kind: 'meeting', title: 'x', date: '2026-03-03', start_time: '09:00', end_time: '10:00' })).status).toBe(201);
  });

  it('4. "today" is the office day, not Greenwich', async () => {
    // 11:30 بالليل جرينتش يوم 19 = 1:30 الصبح يوم 20 في القاهرة و2:30 في الرياض
    const at = Date.UTC(2026, 11, 19, 23, 30);
    expect(localDay('Africa/Cairo', at)).toBe('2026-12-20');
    expect(localDay('Asia/Riyadh', at)).toBe('2026-12-20');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');

    const A = await officeA();
    const own = api(A.token);
    const today = localDay('Africa/Cairo');
    await own('POST', '/api/tasks', { title: 'النهارده', due_date: today });
    await own('POST', '/api/tasks', { title: 'امبارح', due_date: addDays(today, -1) });
    const t = await own('GET', '/api/tasks?due=today');
    expect(t.data.map(x => x.title)).toEqual(['النهارده']);
    const o = await own('GET', '/api/tasks?due=overdue');
    expect(o.data.map(x => x.title)).toEqual(['امبارح']);
  });

  it('5. client and case lists page from the server, and without limit return everything', async () => {
    const A = await officeA();
    const own = api(A.token);
    for (let i = 0; i < 5; i++) {
      const c = (await own('POST', '/api/clients', { name: 'موكل ' + i, phone: '0101111002' + i })).data.id;
      await own('POST', '/api/cases', { client_id: c, case_number: `${i}/2025`, court: 'x' });
    }
    const all = await own('GET', '/api/clients');
    expect(all.data.length).toBe(5);
    const p1 = await own('GET', '/api/clients?limit=2');
    const p2 = await own('GET', '/api/clients?limit=2&offset=2');
    const p3 = await own('GET', '/api/clients?limit=2&offset=4');
    expect([p1.data.length, p2.data.length, p3.data.length]).toEqual([2, 2, 1]);
    expect(new Set([...p1.data, ...p2.data, ...p3.data].map(c => c.id)).size).toBe(5);
    expect((await own('GET', '/api/clients?search=' + encodeURIComponent('موكل 3') + '&limit=2')).data.length).toBe(1);
    const k1 = await own('GET', '/api/cases?archived=0&limit=3');
    const k2 = await own('GET', '/api/cases?archived=0&limit=3&offset=3');
    expect([k1.data.length, k2.data.length]).toEqual([3, 2]);
    expect((await own('GET', '/api/cases?archived=0')).data.length).toBe(5);
  });

  it('6. many wrong passwords lock the device, then the account, but not after a few', async () => {
    const A = await officeA();
    for (let i = 0; i < 10; i++) expect((await loginRaw('a@a.com', 'wrong-' + i)).status).toBe(401);
    // نفس الجهاز: حتى كلمة السر الصح بتستنى
    expect((await loginRaw('a@a.com')).status).toBe(429);

    // الحساب كله: 50 غلط متتالي من أجهزة كتير → مقفول 15 دقيقة
    await env.DB.prepare(`UPDATE users SET failed_logins = 49 WHERE id = (SELECT id FROM users WHERE email = 'a@a.com')`).run();
    const r = await SELF.fetch('https://x/api/auth/login', {
      method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': '10.0.0.9' },
      body: JSON.stringify({ email: 'a@a.com', password: 'wrong' }),
    });
    expect(r.status).toBe(401);
    const u = await env.DB.prepare(`SELECT failed_logins, locked_until FROM users WHERE email = 'a@a.com'`).first();
    expect(new Date(u.locked_until) > new Date()).toBe(true);
    const r2 = await SELF.fetch('https://x/api/auth/login', {
      method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': '10.0.0.10' },
      body: JSON.stringify({ email: 'a@a.com', password: 'password123' }),
    });
    expect(r2.status).toBe(423);
    expect(A.office_id).toBeTruthy();
  });

  it('6b. a successful login resets the counter', async () => {
    await officeA();
    for (let i = 0; i < 3; i++) await loginRaw('a@a.com', 'wrong-' + i);
    expect((await loginRaw('a@a.com')).status).toBe(200);
    const u = await env.DB.prepare(`SELECT failed_logins FROM users WHERE email = 'a@a.com'`).first();
    expect(u.failed_logins).toBe(0);
  });

  it('7. changing the password or "log out everywhere" ends the other devices', async () => {
    const A = await officeA();
    const other = await login('a@a.com');
    const ch = await api(A.token)('PATCH', '/api/auth/password', { old_password: 'password123', new_password: 'newpass456' });
    expect(ch.status).toBe(200);
    expect(ch.data.token).toBeTruthy();
    expect((await api(other)('GET', '/api/clients')).status).toBe(401);
    expect((await api(A.token)('GET', '/api/clients')).status).toBe(401);
    expect((await api(ch.data.token)('GET', '/api/clients')).status).toBe(200);

    const t2 = await login('a@a.com', 'newpass456');
    expect((await api(ch.data.token)('POST', '/api/auth/logout-all', { password: 'wrong' })).status).toBe(401);
    const lo = await api(ch.data.token)('POST', '/api/auth/logout-all', { password: 'newpass456' });
    expect(lo.status).toBe(200);
    expect((await api(t2)('GET', '/api/clients')).status).toBe(401);
    expect((await api(lo.data.token)('GET', '/api/clients')).status).toBe(200);
    // نفس كلمة السر لسه شغالة
    expect((await loginRaw('a@a.com', 'newpass456')).status).toBe(200);
  });

  it('7b. old tokens without a password version are ended by "log out everywhere" too', async () => {
    const A = await officeA();
    const { signJWT } = await import('../worker/lib/jwt.js');
    const u = await env.DB.prepare(`SELECT id, role FROM users WHERE email = 'a@a.com'`).first();
    const legacy = await signJWT({ user_id: u.id, office_id: A.office_id, role: u.role, name: 'x' }, env.JWT_SECRET);
    expect((await api(legacy)('GET', '/api/clients')).status).toBe(200);
    await new Promise(r => setTimeout(r, 1100));
    const lo = await api(A.token)('POST', '/api/auth/logout-all', { password: 'password123' });
    expect(lo.status).toBe(200);
    expect((await api(legacy)('GET', '/api/clients')).status).toBe(401);
  });

  it('8. AI errors reach the user in Arabic, never as raw provider text', () => {
    expect(aiUserError(new Error('Upstream 500: model overloaded at https://api.provider.com'))).toMatch(/[\u0600-\u06FF]/);
    expect(aiUserError(new Error('Request timed out'))).toContain('اتأخر');
    expect(aiUserError(new Error('429 Too Many Requests'))).toContain('ضغط');
    expect(aiUserError(new Error('رصيد الذكاء الاصطناعي خلص'))).toBe('رصيد الذكاء الاصطناعي خلص');
    expect(aiUserError(new Error('Invalid api_key sk-123'))).not.toContain('sk-123');
  });

  it('improvements: conflict of interest, duplicate case number and same-time sessions warn without blocking', async () => {
    const A = await officeA();
    const own = api(A.token);
    const c = (await own('POST', '/api/clients', { name: 'محمد أحمد علي', phone: '01011110101' })).data.id;
    const k = await own('POST', '/api/cases', { client_id: c, case_number: '55/2026', court: 'شمال', opponent_name: 'شركة النور للمقاولات' });
    expect(k.status).toBe(201);
    expect(k.data.warnings).toBeUndefined();

    // الخصم موكل عندنا (همزة مختلفة) + نفس رقم القضية في نفس المحكمة
    const k2 = await own('POST', '/api/cases', { client_id: c, case_number: '55/2026', court: 'شمال', opponent_name: 'محمد احمد علي' });
    expect(k2.status).toBe(201);
    expect(k2.data.warnings.join(' ')).toContain('تعارض مصالح');
    expect(k2.data.warnings.join(' ')).toContain('بنفس الرقم');

    // موكل جديد اسمه زي خصم في قضية عندنا
    const c2 = await own('POST', '/api/clients', { name: 'النور للمقاولات', phone: '01011110102' });
    expect(c2.status).toBe(201);
    expect(c2.data.warnings?.[0]).toContain('55/2026');

    // جلستين نفس الوقت لنفس المحامي (عضو في القضيتين)
    const s1 = await own('POST', '/api/sessions', { case_id: k.data.id, session_date: '2026-05-10', session_time: '10:00' });
    expect(s1.data.warnings).toBeUndefined();
    const s2 = await own('POST', '/api/sessions', { case_id: k2.data.id, session_date: '2026-05-10', session_time: '10:00' });
    expect(s2.status).toBe(201);
    expect(s2.data.warnings?.[0]).toContain('نفس الوقت');
    const s3 = await own('POST', '/api/sessions', { case_id: k2.data.id, session_date: '2026-05-10', session_time: '12:00' });
    expect(s3.data.warnings).toBeUndefined();
  });

  it('improvements: deleting a case with money asks first, and lawyers do not get internal settings', async () => {
    const A = await officeA();
    const own = api(A.token);
    const c = (await own('POST', '/api/clients', { name: 'م', phone: '01011110201' })).data.id;
    const k = (await own('POST', '/api/cases', { client_id: c, case_number: '9/2026', court: 'x' })).data.id;
    await own('POST', '/api/fees', { client_id: c, case_id: k, amount_due: 700 });
    const d1 = await own('DELETE', `/api/cases/${k}`);
    expect(d1.status).toBe(409);
    expect(d1.data.code).toBe('CASE_HAS_MONEY');
    expect((await own('DELETE', `/api/cases/${k}?force=1`)).status).toBe(200);
    const empty = (await own('POST', '/api/cases', { client_id: c, case_number: '10/2026', court: 'x' })).data.id;
    expect((await own('DELETE', `/api/cases/${empty}`)).status).toBe(200);

    await own('GET', '/api/settings');
    await env.DB.prepare(`UPDATE office_settings SET lock_before = '2026-01-01' WHERE office_id = ?`).bind(A.office_id).run();
    const L = await addUser(A.office_id, 'l2@a.com', 'lawyer');
    clearAccessCache(L.id);
    const sl = await api(L.token)('GET', '/api/settings');
    expect(sl.status).toBe(200);
    expect('lock_before' in sl.data).toBe(false);
    expect('ai_privacy_accepted_by' in sl.data).toBe(false);
    expect('currency' in sl.data).toBe(true);
    const so = await own('GET', '/api/settings');
    expect(so.data.lock_before).toBe('2026-01-01');
  });
});

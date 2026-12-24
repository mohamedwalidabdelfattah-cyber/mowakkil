// tests/home.test.js — الرئيسية الجديدة: طلب واحد بالأعداد، كل جزء حسب الصلاحية، والأعداد نفس القوايم المتفلترة
import { describe, it, expect, beforeEach } from 'vitest';
import { env, SELF } from './setup.js';

const SETUP_KEY = 'test-setup-key';
const login = async (email) => (await (await SELF.fetch('https://x/api/auth/login', {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: 'password123' }),
})).json()).token;
let officeN = 0;
let nextUserId = 1000;
async function makeOffice(email, plan = 'pro') {
  // أول مكتب من setup، والباقي يدوي (setup بيتقفل بعد أول مكتب)
  let officeId;
  if (officeN++ === 0) {
    const r = await SELF.fetch('https://x/api/auth/setup', {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-setup-key': SETUP_KEY },
      body: JSON.stringify({ office_name: 'مكتب الرئيسية', email, password: 'password123' }),
    });
    officeId = (await r.json()).office_id;
  } else {
    officeId = (await env.DB.prepare(`INSERT INTO offices (name, status) VALUES ('مكتب تاني', 'active')`).run()).meta.last_row_id;
    await addUser(officeId, email, 'admin');
  }
  await env.DB.prepare(`INSERT OR REPLACE INTO subscriptions (office_id, plan, status) VALUES (?, ?, 'active')`).bind(officeId, plan).run();
  return { office_id: officeId, token: await login(email) };
}
async function addUser(officeId, email, role, scope = 'all') {
  const { hashPassword } = await import('../worker/lib/crypto.js');
  const { hash, salt } = await hashPassword('password123');
  // رقم مستخدم جديد في كل اختبار: الصلاحيات متخزنة في الذاكرة بالرقم، والقاعدة بتتمسح بين الاختبارات
  const id = nextUserId++;
  await env.DB.prepare(`INSERT INTO users (id, office_id, email, password_hash, salt, role, scope) VALUES (?,?,?,?,?,?,?)`)
    .bind(id, officeId, email, hash, salt, role, scope).run();
  return { id, token: await login(email) };
}
const api = (token, method, path, body) => SELF.fetch('https://x' + path, {
  method, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token }, body: body ? JSON.stringify(body) : undefined,
});
const get = async (token, path) => (await api(token, 'GET', path)).json();
const addDays = (d, n) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const sess = (caseId, date, decision = null) => env.DB.prepare(`INSERT INTO sessions (case_id, session_date, decision_type) VALUES (?, ?, ?)`).bind(caseId, date, decision).run();

describe('GET /api/home', () => {
  beforeEach(() => { env.SETUP_KEY = SETUP_KEY; env.JWT_SECRET = 'test-jwt-secret'; officeN = 0; });

  it('من غير دخول مرفوض', async () => {
    expect((await SELF.fetch('https://x/api/home')).status).toBe(401);
  });

  it('الأعداد صح ومطابقة للقوايم المتفلترة، ومكتب تاني ميشوفش حاجة', async () => {
    const o = await makeOffice('home@test.com');
    const empty = await get(o.token, '/api/home');
    const today = empty.today;
    expect(empty.active_cases).toBe(0);
    expect(empty.sessions_today).toEqual([]);
    expect(empty.urgent).toEqual([]);

    const client = (await (await api(o.token, 'POST', '/api/clients', { name: 'موكل الرئيسية', phone: '01000000071' })).json()).id;
    const mk = async (num) => (await (await api(o.token, 'POST', '/api/cases', { case_number: num, client_id: client })).json()).id;
    const kToday = await mk('1 لسنة 2026');   // جلسة النهارده
    const kStale = await mk('2 لسنة 2026');   // آخر جلسة من 40 يوم → راكدة
    const kUndec = await mk('3 لسنة 2026');   // جلسة فاتت من 3 أيام من غير قرار
    const kDone = await mk('4 لسنة 2026');    // جلسة فاتت ليها قرار + جلسة جاية
    const kAppeal = await mk('5 لسنة 2026');  // طعن بعد 5 أيام
    await mk('6 لسنة 2026');                  // من غير جلسات خالص → راكدة
    await sess(kToday, today);
    await sess(kStale, addDays(today, -40));
    await sess(kUndec, addDays(today, -3));
    await sess(kDone, addDays(today, -2), 'postponed');
    await sess(kDone, addDays(today, 1));
    await sess(kAppeal, addDays(today, 5));
    await env.DB.prepare(`INSERT INTO judgments (office_id, case_id, judgment_date, appeal_type, days, deadline, status) VALUES (?, ?, ?, 'appeal', 40, ?, 'open')`)
      .bind(o.office_id, kAppeal, addDays(today, -35), addDays(today, 5)).run();
    await api(o.token, 'POST', '/api/tasks', { title: 'متأخرة', due_date: addDays(today, -1) });
    await api(o.token, 'POST', '/api/tasks', { title: 'جاية', due_date: addDays(today, 3) });
    await api(o.token, 'POST', '/api/fees', { client_id: client, case_id: kToday, amount_due: 1000, due_date: addDays(today, -5) });
    await api(o.token, 'POST', '/api/fees', { client_id: client, case_id: kStale, amount_due: 500, due_date: addDays(today, 10) });
    await api(o.token, 'POST', '/api/poas', { client_id: client, poa_number: '9 ب', notary_office: 'توثيق', poa_type: 'cases', expiry_date: addDays(today, 20) });

    const h = await get(o.token, '/api/home');
    expect(h.active_cases).toBe(6);
    expect(h.sessions_today.map(s => s.case_id)).toEqual([kToday]);
    expect(h.tomorrow_sessions).toBe(1);
    expect(h.week_sessions).toBe(3); // النهارده + بكرة + بعد 5 أيام
    expect(h.undecided).toEqual({ n: 1, last: addDays(today, -3) });
    expect(h.open_tasks).toBe(2);
    expect(h.late_tasks).toBe(1);
    expect(h.late_fees).toEqual({ n: 1, amount: 1000 });
    expect(h.unpaid_fees).toBe(1500);
    expect(h.poa_soon).toBe(1);
    expect(h.uncovered).toBe(0); // التوكيل ساري ونوعه قضايا
    expect(h.urgent.map(u => u.kind)).toEqual(['appeal', 'poa']);
    expect(typeof h.net_month).toBe('number');

    // نفس اللي الفلاتر بتعرضه لما المستخدم يدوس
    const stale = await get(o.token, '/api/cases?smart=stale');
    expect(h.stale_cases).toBe(stale.length);
    expect(h.stale_cases).toBe(2); // آخر جلسة من 40 يوم + اللي مالهاش جلسات خالص
    const appeal = await get(o.token, '/api/cases?smart=appeal');
    expect(h.appeal_soon).toBe(appeal.length);
    expect(h.appeal_soon).toBe(1);
    const lateTasks = await get(o.token, '/api/tasks?due=overdue');
    expect(h.late_tasks).toBe(lateTasks.length);
    const lateFees = await get(o.token, '/api/fees?status=late');
    expect(h.late_fees.n).toBe((lateFees.fees || lateFees).length);

    // مكتب تاني: صفر
    const other = await makeOffice('home-other@test.com');
    const h2 = await get(other.token, '/api/home');
    expect([h2.active_cases, h2.open_tasks, h2.poa_soon, h2.late_fees.n, h2.sessions_today.length]).toEqual([0, 0, 0, 0, 0]);

    // الطلب القديم شغال زي ما هو
    const old = await get(o.token, '/api/dashboard?period=month');
    expect(old.total_cases).toBe(6);
  });

  it('كل دور يشوف اللي يخصه بس: السكرتير من غير فلوس، والمحاسب من غير جلسات، والباقة من غير ماليات', async () => {
    const o = await makeOffice('home-roles@test.com');
    const sec = await addUser(o.office_id, 'home-sec@test.com', 'secretary');
    const acc = await addUser(o.office_id, 'home-acc@test.com', 'accountant');
    const hs = await get(sec.token, '/api/home');
    expect(hs.can.fees).toBe(false);
    expect(hs.late_fees).toBeUndefined();
    expect(hs.net_month).toBeUndefined();
    expect(hs.sessions_today).toEqual([]);
    const ha = await get(acc.token, '/api/home');
    expect(ha.can.agenda).toBe(false);
    expect(ha.sessions_today).toBeUndefined();
    expect(ha.can.fees).toBe(true);
    expect(ha.open_tasks).toBeUndefined();

    const basic = await makeOffice('home-free@test.com', 'free');
    const hb = await get(basic.token, '/api/home');
    expect(hb.can.fees).toBe(false);
    expect(hb.unpaid_fees).toBeUndefined();
  });

  it('المحامي «المكلّف بيها بس» يشوف أعداد قضاياه هو', async () => {
    const o = await makeOffice('home-scope@test.com');
    const client = (await (await api(o.token, 'POST', '/api/clients', { name: 'موكل', phone: '01000000072' })).json()).id;
    const k1 = (await (await api(o.token, 'POST', '/api/cases', { case_number: 'أ', client_id: client })).json()).id;
    await api(o.token, 'POST', '/api/cases', { case_number: 'ب', client_id: client });
    const law = await addUser(o.office_id, 'home-law@test.com', 'lawyer', 'assigned');
    await env.DB.prepare(`INSERT INTO case_members (case_id, user_id, office_id) VALUES (?, ?, ?)`).bind(k1, law.id, o.office_id).run();
    const today = (await get(o.token, '/api/home')).today;
    await sess(k1, today);
    const h = await get(law.token, '/api/home');
    expect(h.active_cases).toBe(1);
    expect(h.sessions_today.length).toBe(1);
    expect((await get(o.token, '/api/home')).active_cases).toBe(2);
  });
});

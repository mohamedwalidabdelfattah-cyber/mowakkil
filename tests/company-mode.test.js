// tests/company-mode.test.js
// نوع الحساب (مكتب / شركة) — المرحلة 1 من «موكل للشركات» (docs/CORPORATE-RESEARCH-2026-12-25.md)
// أهم حاجة: المكاتب الموجودة مش بتتأثر خالص
import { describe, it, expect, beforeEach } from 'vitest';
import { env, SELF } from './setup.js';
import { addDays, localDay } from '../worker/lib/today.js';
import { clearAccessCache } from '../worker/lib/permissions.js';

const SETUP_KEY = 'test-setup-key';
let n = 0;

async function call(method, path, body, token, headers = {}) {
  const h = { 'content-type': 'application/json', ...headers };
  if (token) h.authorization = 'Bearer ' + token;
  const r = await SELF.fetch('https://x' + path, { method, headers: h, body: body ? JSON.stringify(body) : undefined });
  let data = null; try { data = await r.json(); } catch {}
  return { status: r.status, data: data?.data ?? data, error: data?.error };
}

const signup = (extra = {}) => (++n, call('POST', '/api/signup', {
  office_name: 'حساب ' + n, full_name: 'مدير ' + n, phone: '012' + String(30000000 + n * 7717), password: 'password123', country: 'EG', ...extra,
}, null, { 'cf-connecting-ip': '10.9.0.' + n }));

async function member(owner, role = 'lawyer') {
  ++n;
  const phone = '015' + String(40000000 + n * 6113);
  const r = await call('POST', '/api/team', { full_name: 'عضو ' + n, phone, password: 'password123', role }, owner.token);
  expect(r.status).toBe(201);
  clearAccessCache();
  const l = await call('POST', '/api/auth/login', { email: phone, password: 'password123' });
  expect(l.status).toBe(200);
  return { id: r.data.id, token: l.data.token };
}

async function company(extra = {}) {
  const s = await signup({ org_type: 'company', org_size: 'team', sector: 'real_estate', ...extra });
  expect(s.status).toBe(201);
  // الاشتراك المدفوع (عشان الفريق) — التجربة بتاعة التسجيل Pro أصلاً
  return { office_id: s.data.office_id, token: s.data.token, data: s.data };
}

// كاش الصلاحيات في الذاكرة ممكن يكون فيه نفس رقم المستخدم من اختبار تاني
beforeEach(() => { env.SETUP_KEY = SETUP_KEY; env.JWT_SECRET = 'test-jwt-secret'; clearAccessCache(); });

describe('نوع الحساب: التسجيل والإعدادات', () => {
  it('التسجيل من غير نوع = مكتب (زي ما كان بالظبط)', async () => {
    const s = await signup();
    expect(s.status).toBe(201);
    expect(s.data.org_type).toBe('firm');
    const row = await env.DB.prepare('SELECT org_type, org_size, sector FROM office_settings WHERE office_id = ?').bind(s.data.office_id).first();
    expect(row).toEqual({ org_type: 'firm', org_size: null, sector: null });
    const me = await call('GET', '/api/team/me', null, s.data.token);
    expect(me.data.org_type).toBe('firm');
  });

  it('التسجيل كشركة بيحفظ النوع والحجم والقطاع — وأي قيمة غلط بتتجاهل', async () => {
    const c = await company();
    expect(c.data.org_type).toBe('company');
    const row = await env.DB.prepare('SELECT org_type, org_size, sector FROM office_settings WHERE office_id = ?').bind(c.office_id).first();
    expect(row).toEqual({ org_type: 'company', org_size: 'team', sector: 'real_estate' });
    expect((await call('GET', '/api/team/me', null, c.token)).data.org_type).toBe('company');

    const bad = await signup({ org_type: 'hacker', org_size: 'x', sector: 'y' });
    expect(bad.data.org_type).toBe('firm');
    const firmWithSector = await signup({ sector: 'real_estate' });
    const r2 = await env.DB.prepare('SELECT sector FROM office_settings WHERE office_id = ?').bind(firmWithSector.data.office_id).first();
    expect(r2.sector).toBeNull();
  });

  it('المالك بس اللي يغيّر النوع، والتغيير مش بيمسح بيانات وبيتسجل', async () => {
    const s = await signup();
    const cl = (await call('POST', '/api/clients', { name: 'موكل قديم' }, s.data.token)).data.id;
    const cs = (await call('POST', '/api/cases', { client_id: cl, case_number: '1/2026', court: 'محكمة' }, s.data.token)).data.id;
    const law = await member({ token: s.data.token });
    expect((await call('PATCH', '/api/settings', { org_type: 'company' }, law.token)).status).toBe(403);
    expect((await call('PATCH', '/api/settings', { org_type: 'bank' }, s.data.token)).status).toBe(400);
    expect((await call('PATCH', '/api/settings', { org_size: 'huge' }, s.data.token)).status).toBe(400);

    expect((await call('PATCH', '/api/settings', { org_type: 'company', org_size: 'solo', sector: 'construction' }, s.data.token)).status).toBe(200);
    expect((await call('GET', '/api/team/me', null, s.data.token)).data.org_type).toBe('company');
    const a = await env.DB.prepare(`SELECT metadata FROM audit_log WHERE office_id = ? AND entity = 'settings' ORDER BY id DESC LIMIT 1`).bind(s.data.office_id).first();
    expect(JSON.parse(a.metadata).org_type).toEqual({ from: 'firm', to: 'company' });

    // البيانات زي ما هي
    expect((await call('GET', '/api/clients', null, s.data.token)).data.some(x => x.id === cl)).toBe(true);
    expect((await call('GET', `/api/cases/${cs}/profile`, null, s.data.token)).status).toBe(200);

    // يرجع مكتب تاني
    expect((await call('PATCH', '/api/settings', { org_type: 'firm' }, s.data.token)).status).toBe(200);
    expect((await call('GET', '/api/team/me', null, s.data.token)).data.org_type).toBe('firm');
  });
});

describe('وضع الشركة: القضايا السرية', () => {
  it('السرية لفريقها والمدير بس: القايمة والملف والجلسات والمهام والبحث', async () => {
    const c = await company();
    const law = await member(c);
    const ent = (await call('POST', '/api/clients', { name: 'الشركة الأم' }, c.token)).data.id;
    const open = (await call('POST', '/api/cases', { client_id: ent, case_number: 'OPEN-1', court: 'محكمة' }, c.token)).data.id;
    const secret = (await call('POST', '/api/cases', { client_id: ent, case_number: 'SECRET-1', court: 'محكمة', confidential: 1 }, c.token)).data.id;
    const day = addDays(localDay(), 3);
    await env.DB.prepare('INSERT INTO sessions (case_id, session_date) VALUES (?, ?), (?, ?)').bind(open, day, secret, day).run();
    await env.DB.prepare(`INSERT INTO tasks (office_id, case_id, title, status) VALUES (?, ?, 'مهمة سرية', 'جديدة')`).bind(c.office_id, secret).run();

    // المدير شايف الاتنين
    const mine = (await call('GET', '/api/cases', null, c.token)).data;
    expect(mine.map(x => x.case_number)).toEqual(expect.arrayContaining(['OPEN-1', 'SECRET-1']));

    // المحامي (مش في الفريق): مش شايف السرية في أي مكان
    const list = (await call('GET', '/api/cases', null, law.token)).data;
    expect(list.map(x => x.case_number)).toContain('OPEN-1');
    expect(list.map(x => x.case_number)).not.toContain('SECRET-1');
    expect((await call('GET', `/api/cases/${secret}/profile`, null, law.token)).status).toBe(404);
    expect((await call('PATCH', `/api/cases/${secret}`, { court: 'تغيير' }, law.token)).status).toBe(404);
    const ag = await call('GET', `/api/calendar/events?from=${day}&to=${day}`, null, law.token);
    expect(JSON.stringify(ag.data)).not.toContain('SECRET-1');
    expect(JSON.stringify(ag.data)).toContain('OPEN-1');
    const tasks = (await call('GET', '/api/tasks', null, law.token)).data;
    expect(tasks.some(t => t.title === 'مهمة سرية')).toBe(false);
    const srch = await call('GET', '/api/settings/search?q=SECRET', null, law.token);
    expect(JSON.stringify(srch.data)).not.toContain('SECRET-1');
    const ent2 = await call('GET', `/api/clients/${ent}/profile`, null, law.token);
    expect(JSON.stringify(ent2.data)).not.toContain('SECRET-1');

    // الإشعارات والتقادم والرئيسية
    await env.DB.prepare(`INSERT INTO notifications (office_id, user_id, type, title, body, reference_type, reference_id) VALUES (?, NULL, 'case_created', 'إشعار سري', 'SECRET-N', 'case', ?), (?, NULL, 'case_created', 'إشعار عادي', 'OPEN-N', 'case', ?)`).bind(c.office_id, secret, c.office_id, open).run();
    const nt = JSON.stringify((await call('GET', '/api/notifications', null, law.token)).data);
    expect(nt).toContain('OPEN-N');
    expect(nt).not.toContain('SECRET-N');
    expect(JSON.stringify((await call('GET', '/api/notifications', null, c.token)).data)).toContain('SECRET-N');
    await env.DB.prepare(`INSERT INTO limitations (office_id, case_id, title, lim_type, months, start_date, status, deadline) VALUES (?, ?, 'تقادم سري', 'civil', 36, '2026-01-01', 'open', ?)`).bind(c.office_id, secret, addDays(localDay(), 10)).run();
    const lim = JSON.stringify((await call('GET', '/api/limitations', null, law.token)).data);
    expect(lim).not.toContain('تقادم سري');
    const home = await call('GET', '/api/home', null, law.token);
    if (home.status === 200) expect(JSON.stringify(home.data)).not.toContain('SECRET-1');

    // لما يتضاف لفريق القضية يشوفها
    expect((await call('PUT', `/api/cases/${secret}/members`, { user_ids: [law.id] }, c.token)).status).toBeLessThan(300);
    const after = (await call('GET', '/api/cases', null, law.token)).data;
    expect(after.map(x => x.case_number)).toContain('SECRET-1');
    expect((await call('GET', `/api/cases/${secret}/profile`, null, law.token)).status).toBe(200);
  });

  it('في المكتب العادي «السرية» مالهاش أي تأثير (زي ما كان)', async () => {
    const s = await signup();
    const law = await member({ token: s.data.token });
    const id = (await call('POST', '/api/cases', { case_number: 'FIRM-C', court: 'محكمة', confidential: 1 }, s.data.token)).data.id;
    // العمود اتحفظ بس المكتب مش شركة → المحامي شايفها عادي
    expect((await call('GET', '/api/cases', null, law.token)).data.map(x => x.case_number)).toContain('FIRM-C');
    expect((await call('GET', `/api/cases/${id}/profile`, null, law.token)).status).toBe(200);
  });

  it('اللي خلّى القضية سرية بيفضل في فريقها، والتعديل من غير الحقول الجديدة مبيغيّرهاش', async () => {
    const c = await company();
    const law = await member(c);
    const id = (await call('POST', '/api/cases', { case_number: 'X-1', court: 'محكمة' }, law.token)).data.id;
    expect((await call('PATCH', `/api/cases/${id}`, { confidential: 1 }, law.token)).status).toBe(200);
    expect((await call('GET', `/api/cases/${id}/profile`, null, law.token)).status).toBe(200);
    expect((await call('PATCH', `/api/cases/${id}`, { court: 'محكمة تانية' }, law.token)).status).toBe(200);
    const row = await env.DB.prepare('SELECT confidential, court FROM cases WHERE id = ?').bind(id).first();
    expect(row).toEqual({ confidential: 1, court: 'محكمة تانية' });
  });
});

describe('وضع الشركة: المحامين الخارجيين والجهات', () => {
  it('سجل المحامين الخارجيين وربطه بالقضية وميزانيته — ومعزول بين الحسابات', async () => {
    const c = await company();
    const other = await company();
    const oc = await call('POST', '/api/outside-counsel', { name: 'مكتب النجد', specialty: 'عمالي' }, c.token);
    expect(oc.status).toBe(201);
    expect((await call('POST', '/api/outside-counsel', { name: '' }, c.token)).status).toBe(400);
    const id = (await call('POST', '/api/cases', { case_number: 'OC-1', court: 'محكمة', outside_counsel_id: oc.data.id, outside_budget: 25000 }, c.token)).data.id;
    const prof = await call('GET', `/api/cases/${id}/profile`, null, c.token);
    expect(prof.data.case.outside_counsel_name).toBe('مكتب النجد');
    const list = (await call('GET', '/api/outside-counsel', null, c.token)).data;
    expect(list[0]).toMatchObject({ name: 'مكتب النجد', open_cases: 1, total_budget: 25000 });

    // حساب تاني مش شايفه ومينفعش يربط بيه
    expect((await call('GET', '/api/outside-counsel', null, other.token)).data).toEqual([]);
    expect((await call('POST', '/api/cases', { case_number: 'OC-2', court: 'م', outside_counsel_id: oc.data.id }, other.token)).status).toBe(400);
    expect((await call('PATCH', `/api/outside-counsel/${oc.data.id}`, { name: 'اختراق' }, other.token)).status).toBe(404);
    expect((await call('PATCH', `/api/cases/${id}`, { outside_budget: -5 }, c.token)).status).toBe(400);

    // الإيقاف مش بيمسح الربط
    expect((await call('DELETE', `/api/outside-counsel/${oc.data.id}`, null, c.token)).status).toBe(200);
    expect((await call('GET', '/api/outside-counsel', null, c.token)).data).toEqual([]);
    expect((await call('GET', `/api/cases/${id}/profile`, null, c.token)).data.case.outside_counsel_name).toBe('مكتب النجد');
  });

  it('نوع الجهة وتبعيتها: بيتحفظوا، وممنوع التبعية لنفسها أو الدايرة أو جهة من حساب تاني', async () => {
    const c = await company();
    const other = await company();
    const parent = (await call('POST', '/api/clients', { name: 'المجموعة', entity_type: 'parent' }, c.token)).data.id;
    const sub = (await call('POST', '/api/clients', { name: 'شركة تابعة', entity_type: 'subsidiary', parent_id: parent }, c.token)).data.id;
    const rows = (await call('GET', '/api/clients', null, c.token)).data;
    expect(rows.find(x => x.id === sub)).toMatchObject({ entity_type: 'subsidiary', parent_id: parent, parent_name: 'المجموعة' });
    expect((await call('POST', '/api/clients', { name: 'غلط', entity_type: 'alien' }, c.token)).status).toBe(400);
    expect((await call('PATCH', `/api/clients/${sub}`, { parent_id: sub }, c.token)).status).toBe(400);
    expect((await call('PATCH', `/api/clients/${parent}`, { parent_id: sub }, c.token)).status).toBe(400);
    const foreign = (await call('POST', '/api/clients', { name: 'برا' }, other.token)).data.id;
    expect((await call('PATCH', `/api/clients/${sub}`, { parent_id: foreign }, c.token)).status).toBe(400);
    // تعديل من غير الحقول الجديدة (الشاشات القديمة) → يفضلوا زي ما هما
    expect((await call('PATCH', `/api/clients/${sub}`, { name: 'شركة تابعة 2' }, c.token)).status).toBe(200);
    const r = await env.DB.prepare('SELECT entity_type, parent_id FROM clients WHERE id = ?').bind(sub).first();
    expect(r).toEqual({ entity_type: 'subsidiary', parent_id: parent });
  });
});

describe('السوبر أدمن: تغيير نوع الحساب', () => {
  it('نوع الحساب ظاهر ويتغيّر ويتسجل — والقيمة الغلط بتترفض', async () => {
    const s = await signup();
    await SELF.fetch('https://x/api/superadmin/setup', { method: 'POST', headers: { 'content-type': 'application/json', 'x-setup-key': SETUP_KEY }, body: JSON.stringify({ email: 'owner@sa-org.test', password: 'sa-pass-12345', full_name: 'المالك' }) });
    const T = (await call('POST', '/api/superadmin/login', { email: 'owner@sa-org.test', password: 'sa-pass-12345' })).data.token;
    expect(T).toBeTruthy();
    const path = `/api/superadmin/offices/${s.data.office_id}`;
    expect((await call('GET', path, null, T)).data.office.org_type).toBe('firm');
    expect((await call('PATCH', path, { org_type: 'bank' }, T)).status).toBe(400);
    expect((await call('PATCH', path, { org_type: 'company' }, T)).status).toBe(200);
    expect((await call('GET', path, null, T)).data.office.org_type).toBe('company');
    expect((await call('GET', '/api/team/me', null, s.data.token)).data.org_type).toBe('company');
    const a = await env.DB.prepare(`SELECT metadata FROM audit_log WHERE office_id = ? AND action = 'org_type_change'`).bind(s.data.office_id).first();
    expect(JSON.parse(a.metadata)).toMatchObject({ from: 'firm', to: 'company' });
    // الاشتراك ما اتغيّرش
    const sub = await env.DB.prepare('SELECT plan, status FROM subscriptions WHERE office_id = ?').bind(s.data.office_id).first();
    expect(sub).toEqual({ plan: 'pro', status: 'trial' });
  });
});

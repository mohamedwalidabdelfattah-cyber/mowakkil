// tests/contracts.test.js
// سجل العقود — المرحلة 2 من «موكل للشركات». المكاتب (firm) مالهاش أي مسار هنا.
import { describe, it, expect, beforeEach } from 'vitest';
import { env, SELF } from './setup.js';
import { clearAccessCache } from '../worker/lib/permissions.js';
import { cairoDay } from '../worker/lib/ai-quota.js';
import { checkContracts } from '../worker/services/notification-jobs.js';
import { addMonthsISO, noticeDate, addDaysISO, contractAlert, canTransition } from '../web/js/contracts.js';

const SETUP_KEY = 'test-setup-key';
let n = 500;

async function call(method, path, body, token, headers = {}) {
  const h = { 'content-type': 'application/json', ...headers };
  if (token) h.authorization = 'Bearer ' + token;
  const r = await SELF.fetch('https://x' + path, { method, headers: h, body: body ? JSON.stringify(body) : undefined });
  let data = null; try { data = await r.json(); } catch {}
  return { status: r.status, data: data?.data ?? data, error: data?.error };
}
const signup = (extra = {}) => (++n, call('POST', '/api/signup', {
  office_name: 'حساب ' + n, full_name: 'مدير ' + n, phone: '012' + String(50000000 + n * 7717), password: 'password123', country: 'EG', ...extra,
}, null, { 'cf-connecting-ip': '10.8.' + (n % 250) + '.1' }));
async function company() {
  const s = await signup({ org_type: 'company', org_size: 'team', sector: 'real_estate' });
  expect(s.status).toBe(201);
  return { office_id: s.data.office_id, token: s.data.token, user_id: s.data.user?.id };
}
async function member(owner, role = 'lawyer') {
  ++n;
  const phone = '015' + String(60000000 + n * 6113);
  const r = await call('POST', '/api/team', { full_name: 'عضو ' + n, phone, password: 'password123', role }, owner.token);
  expect(r.status).toBe(201);
  clearAccessCache();
  const l = await call('POST', '/api/auth/login', { email: phone, password: 'password123' });
  expect(l.status).toBe(200);
  return { id: r.data.id, token: l.data.token };
}

beforeEach(() => { env.SETUP_KEY = SETUP_KEY; env.JWT_SECRET = 'test-jwt-secret'; clearAccessCache(); });

describe('حسابات التواريخ (ملف مشترك)', () => {
  it('الإخطار والتجديد وآخر الشهر', () => {
    expect(noticeDate('2027-06-30', 60, 1)).toBe('2027-05-01');
    expect(noticeDate('2027-06-30', 60, 0)).toBeNull();
    expect(noticeDate('2027-06-30', 0, 1)).toBeNull();
    expect(addMonthsISO('2027-01-31', 1)).toBe('2027-02-28');
    expect(addMonthsISO('2028-01-31', 1)).toBe('2028-02-29');
    expect(addMonthsISO('2027-11-15', 14)).toBe('2029-01-15');
    expect(canTransition('draft', 'active')).toBeNull();
    expect(canTransition('review', 'approved').approve).toBe(true);
    const t = '2027-01-01';
    expect(contractAlert({ status: 'active', end_date: '2027-03-01', notice_date: '2027-01-10' }, t).kind).toBe('notice');
    expect(contractAlert({ status: 'active', end_date: '2027-02-01' }, t).kind).toBe('expiry');
    expect(contractAlert({ status: 'draft', end_date: '2027-01-02' }, t)).toBeNull();
  });
});

describe('سجل العقود', () => {
  it('حساب المكتب: مفيش عقود خالص (404) — والمكاتب مش بتشوف أي فرق', async () => {
    const f = await signup();
    expect((await call('GET', '/api/contracts', null, f.data.token)).status).toBe(404);
    expect((await call('GET', '/api/contracts/summary', null, f.data.token)).status).toBe(404);
    expect((await call('POST', '/api/contracts', { title: 'x' }, f.data.token)).status).toBe(404);
  });

  it('إضافة وتعديل، وآخر ميعاد إخطار بيتحسب، والبيانات الغلط بتترفض', async () => {
    const c = await company();
    const cl = (await call('POST', '/api/clients', { name: 'شركة تابعة', entity_type: 'subsidiary' }, c.token)).data.id;
    expect((await call('POST', '/api/contracts', { counterparty: 'x' }, c.token)).status).toBe(400);
    expect((await call('POST', '/api/contracts', { title: 'x', end_date: '2027-13-40' }, c.token)).status).toBe(400);
    expect((await call('POST', '/api/contracts', { title: 'x', start_date: '2027-05-01', end_date: '2027-01-01' }, c.token)).status).toBe(400);
    expect((await call('POST', '/api/contracts', { title: 'x', value: -5 }, c.token)).status).toBe(400);
    expect((await call('POST', '/api/contracts', { title: 'x', contract_type: 'weapon' }, c.token)).status).toBe(400);

    const r = await call('POST', '/api/contracts', {
      title: 'عقد توريد', contract_type: 'supply', client_id: cl, counterparty: 'المورد', value: 150000, currency: 'EGP',
      start_date: '2027-01-01', end_date: '2027-12-31', auto_renew: 1, renewal_months: 12, notice_days: 90,
    }, c.token);
    expect(r.status).toBe(201);
    expect(r.data.status).toBe('draft');
    expect(r.data.notice_date).toBe('2027-10-02');
    const one = await call('GET', `/api/contracts/${r.data.id}`, null, c.token);
    expect(one.data.contract.client_name).toBe('شركة تابعة');
    expect(one.data.events[0].action).toBe('create');
    expect(one.data.can_approve).toBe(true);

    const u = await call('PATCH', `/api/contracts/${r.data.id}`, { notice_days: 30 }, c.token);
    expect(u.data.notice_date).toBe('2027-12-01');
    const u2 = await call('PATCH', `/api/contracts/${r.data.id}`, { auto_renew: 0 }, c.token);
    expect(u2.data.notice_date).toBeNull();
    const row = await env.DB.prepare('SELECT title, value, notice_days FROM contracts WHERE id = ?').bind(r.data.id).first();
    expect(row).toEqual({ title: 'عقد توريد', value: 150000, notice_days: 30 });
  });

  it('العزل: حساب تاني ميشوفش ولا يربط بجهة أو قضية مش بتاعته', async () => {
    const a = await company(), b = await company();
    const k = (await call('POST', '/api/contracts', { title: 'سري جداً' }, a.token)).data.id;
    expect((await call('GET', `/api/contracts/${k}`, null, b.token)).status).toBe(404);
    expect((await call('PATCH', `/api/contracts/${k}`, { title: 'x' }, b.token)).status).toBe(404);
    expect((await call('POST', `/api/contracts/${k}/status`, { to: 'review' }, b.token)).status).toBe(404);
    expect((await call('DELETE', `/api/contracts/${k}`, null, b.token)).status).toBe(404);
    expect((await call('GET', '/api/contracts?filter=', null, b.token)).data.items.length).toBe(0);
    const clA = (await call('POST', '/api/clients', { name: 'جهة أ' }, a.token)).data.id;
    expect((await call('POST', '/api/contracts', { title: 'x', client_id: clA }, b.token)).status).toBe(400);
  });

  it('المراحل: نقلات مسموحة بس، والاعتماد للمدير/الشريك، وكل حركة بتتسجل', async () => {
    const c = await company();
    const law = await member(c, 'lawyer');
    const k = (await call('POST', '/api/contracts', { title: 'عقد إيجار', end_date: '2028-01-01' }, c.token)).data.id;
    expect((await call('POST', `/api/contracts/${k}/status`, { to: 'active' }, c.token)).status).toBe(400);
    expect((await call('POST', `/api/contracts/${k}/status`, { to: 'review' }, law.token)).status).toBe(200);
    const deny = await call('POST', `/api/contracts/${k}/status`, { to: 'approved' }, law.token);
    expect(deny.status).toBe(403);
    expect((await call('GET', `/api/contracts/${k}`, null, law.token)).data.can_approve).toBe(false);
    const partner = await member(c, 'partner');
    expect((await call('POST', `/api/contracts/${k}/status`, { to: 'approved' }, partner.token)).status).toBe(200);
    for (const to of ['signed', 'active']) expect((await call('POST', `/api/contracts/${k}/status`, { to }, law.token)).status).toBe(200);
    const d = await call('GET', `/api/contracts/${k}`, null, c.token);
    expect(d.data.contract.status).toBe('active');
    expect(d.data.events.filter(e => e.action === 'status').map(e => e.to_status)).toEqual(['active', 'signed', 'approved', 'review']);
    const audit = await env.DB.prepare(`SELECT COUNT(*) AS n FROM audit_log WHERE entity = 'contract' AND entity_id = ?`).bind(k).first();
    expect(audit.n).toBeGreaterThanOrEqual(5);
    // سكرتير: يشوف بس (مفيش cases.edit)
    const sec = await member(c, 'secretary');
    expect((await call('GET', `/api/contracts/${k}`, null, sec.token)).status).toBe(200);
    expect((await call('POST', `/api/contracts/${k}/status`, { to: 'expired' }, sec.token)).status).toBe(403);
    expect((await call('POST', '/api/contracts', { title: 'x' }, sec.token)).status).toBe(403);
  });

  it('التجديد اليدوي بيمد النهاية ويرجع الإخطار', async () => {
    const c = await company();
    const k = (await call('POST', '/api/contracts', { title: 'خدمات', status: 'active', end_date: '2027-03-31', auto_renew: 1, renewal_months: 12, notice_days: 30 }, c.token)).data.id;
    const r = await call('POST', `/api/contracts/${k}/renew`, { months: 6 }, c.token);
    expect(r.data).toMatchObject({ end_date: '2027-09-30', notice_date: '2027-08-31', status: 'active' });
    const draft = (await call('POST', '/api/contracts', { title: 'مسودة', end_date: '2027-03-31' }, c.token)).data.id;
    expect((await call('POST', `/api/contracts/${draft}/renew`, {}, c.token)).status).toBe(400);
  });

  it('العقد السري: للمسؤول واللي ضافه والمدير بس — في القايمة والملف والأرقام والإشعارات', async () => {
    const c = await company();
    const a = await member(c, 'lawyer'), b = await member(c, 'lawyer');
    const today = cairoDay();
    const k = (await call('POST', '/api/contracts', { title: 'استحواذ', confidential: 1, owner_user_id: a.id, status: 'active', end_date: addDaysISO(today, 30) }, c.token)).data.id;
    const open = (await call('POST', '/api/contracts', { title: 'عادي', status: 'active', end_date: addDaysISO(today, 30) }, c.token)).data.id;
    const ids = t => call('GET', '/api/contracts?filter=', null, t).then(r => r.data.items.map(x => x.id));
    expect(await ids(c.token)).toEqual(expect.arrayContaining([k, open]));
    expect(await ids(a.token)).toEqual(expect.arrayContaining([k, open]));
    expect(await ids(b.token)).toEqual([open]);
    expect((await call('GET', `/api/contracts/${k}`, null, b.token)).status).toBe(404);
    expect((await call('PATCH', `/api/contracts/${k}`, { confidential: 0 }, b.token)).status).toBe(404);
    expect((await call('GET', '/api/contracts/summary', null, b.token)).data.expiring30).toBe(1);
    expect((await call('GET', '/api/contracts/summary', null, c.token)).data.expiring30).toBe(2);

    // إشعار «بيخلص بعد 30 يوم» للاتنين: b يشوف بتاع العقد العادي بس
    expect(await checkContracts(env)).toBeGreaterThanOrEqual(2);
    expect(await checkContracts(env)).toBe(0); // مرة واحدة في اليوم
    const notifs = async t => ((await call('GET', '/api/notifications', null, t)).data?.items || (await call('GET', '/api/notifications', null, t)).data || [])
      .filter(x => x.type === 'contract_expiry').map(x => x.reference_id);
    expect(await notifs(b.token)).toEqual([open]);
    expect((await notifs(a.token)).sort()).toEqual([k, open].sort());

    // اللي بيعلّم عقد سري بيفضل شايفه
    const mine = (await call('POST', '/api/contracts', { title: 'بتاعي', owner_user_id: a.id }, c.token)).data.id;
    expect((await call('PATCH', `/api/contracts/${mine}`, { confidential: 1 }, b.token)).status).toBe(200);
    expect((await call('GET', `/api/contracts/${mine}`, null, b.token)).status).toBe(200);
  });

  it('عقد على قضية سرية: مخفي عن اللي مش في فريق القضية', async () => {
    const c = await company();
    const out = await member(c, 'lawyer');
    const cs = (await call('POST', '/api/cases', { case_number: 'س/1', court: 'محكمة', confidential: 1 }, c.token)).data.id;
    const k = (await call('POST', '/api/contracts', { title: 'تسوية', case_id: cs }, c.token)).data.id;
    expect((await call('GET', `/api/contracts/${k}`, null, out.token)).status).toBe(404);
    expect((await call('POST', '/api/contracts', { title: 'x', case_id: cs }, out.token)).status).toBe(400);
  });

  it('الفحص اليومي: العقد اللي عدّى بيتجدد لو تلقائي وإلا بينتهي — وإشعار الإخطار عاجل', async () => {
    const c = await company();
    const today = cairoDay();
    const past = addDaysISO(today, -3);
    const auto = (await call('POST', '/api/contracts', { title: 'تلقائي', status: 'active', end_date: past, auto_renew: 1, renewal_months: 12, notice_days: 30 }, c.token)).data.id;
    const fixed = (await call('POST', '/api/contracts', { title: 'محدد', status: 'active', end_date: past }, c.token)).data.id;
    const notice = (await call('POST', '/api/contracts', { title: 'إخطار', status: 'active', end_date: addDaysISO(today, 37), auto_renew: 1, notice_days: 30 }, c.token)).data.id;
    await checkContracts(env);
    const a = await env.DB.prepare('SELECT status, end_date, notice_date FROM contracts WHERE id = ?').bind(auto).first();
    expect(a.status).toBe('active');
    expect(a.end_date).toBe(addMonthsISO(past, 12));
    expect(a.notice_date).toBe(noticeDate(a.end_date, 30, 1));
    expect((await env.DB.prepare('SELECT status FROM contracts WHERE id = ?').bind(fixed).first()).status).toBe('expired');
    const nn = await env.DB.prepare(`SELECT priority FROM notifications WHERE reference_type = 'contract' AND reference_id = ? AND type = 'contract_notice'`).bind(notice).first();
    expect(nn.priority).toBe('high'); // باقي 7 أيام
    const rn = await env.DB.prepare(`SELECT COUNT(*) AS n FROM notifications WHERE reference_type = 'contract' AND reference_id = ? AND type = 'contract_renewed'`).bind(auto).first();
    expect(rn.n).toBe(1);
  });

  it('النسخ: ملف من نفس الحساب بس، والفلاتر والصفحات', async () => {
    const c = await company(), other = await company();
    const k = (await call('POST', '/api/contracts', { title: 'نسخ' }, c.token)).data.id;
    expect((await call('POST', `/api/contracts/${k}/versions`, {}, c.token)).status).toBe(400);
    const docO = await env.DB.prepare(`INSERT INTO documents (office_id, file_name, r2_key) VALUES (?, 'x.pdf', 'd1_x')`).bind(other.office_id).run();
    expect((await call('POST', `/api/contracts/${k}/versions`, { document_id: docO.meta.last_row_id }, c.token)).status).toBe(400);
    expect((await call('POST', `/api/contracts/${k}/versions`, { label: 'أولى' }, c.token)).data.version_no).toBe(1);
    expect((await call('POST', `/api/contracts/${k}/versions`, { label: 'تانية' }, c.token)).data.version_no).toBe(2);
    expect((await call('GET', `/api/contracts/${k}`, null, c.token)).data.versions.map(v => v.version_no)).toEqual([2, 1]);

    for (let i = 0; i < 52; i++) await env.DB.prepare(`INSERT INTO contracts (office_id, title, status) VALUES (?, ?, 'draft')`).bind(c.office_id, 'كتير ' + i).run();
    const p1 = await call('GET', '/api/contracts?filter=open', null, c.token);
    expect(p1.data.items.length).toBe(50);
    expect(p1.data.more).toBe(true);
    const p2 = await call('GET', '/api/contracts?filter=open&page=2', null, c.token);
    expect(p2.data.items.length).toBe(3);
    expect(p2.data.more).toBe(false);
    expect((await call('GET', '/api/contracts?q=' + encodeURIComponent('نسخ'), null, c.token)).data.items.length).toBe(1);
    expect((await call('GET', '/api/contracts?filter=review', null, c.token)).data.items.length).toBe(0);
    // الحذف = بيتشال من القايمة
    expect((await call('DELETE', `/api/contracts/${k}`, null, c.token)).status).toBe(200);
    expect((await call('GET', `/api/contracts/${k}`, null, c.token)).status).toBe(404);
  });

  it('مستندات القضايا السرية وملفات العقود السرية مش بتظهر لغير فريقها (شركة بس)', async () => {
    const c = await company();
    const out = await member(c, 'lawyer');
    const cs = (await call('POST', '/api/cases', { case_number: 'س/2', court: 'محكمة', confidential: 1 }, c.token)).data.id;
    const d1 = (await env.DB.prepare(`INSERT INTO documents (office_id, case_id, file_name, r2_key) VALUES (?, ?, 'secret.pdf', 'd1_s')`).bind(c.office_id, cs).run()).meta.last_row_id;
    const d2 = (await env.DB.prepare(`INSERT INTO documents (office_id, file_name, r2_key) VALUES (?, 'contract.pdf', 'd1_c')`).bind(c.office_id).run()).meta.last_row_id;
    const d3 = (await env.DB.prepare(`INSERT INTO documents (office_id, file_name, r2_key) VALUES (?, 'open.pdf', 'd1_o')`).bind(c.office_id).run()).meta.last_row_id;
    const k = (await call('POST', '/api/contracts', { title: 'سري', confidential: 1 }, c.token)).data.id;
    await call('POST', `/api/contracts/${k}/versions`, { document_id: d2 }, c.token);
    const docs = (await call('GET', '/api/documents', null, out.token)).data.map(x => x.id);
    expect(docs).toContain(d3);
    expect(docs).not.toContain(d1);
    expect(docs).not.toContain(d2);
    expect((await call('GET', `/api/documents/${d2}/download`, null, out.token)).status).toBe(404);
    expect((await call('PATCH', `/api/documents/${d1}`, { notes: 'x' }, out.token)).status).toBe(404);
    const all = (await call('GET', '/api/documents', null, c.token)).data.map(x => x.id);
    expect(all).toEqual(expect.arrayContaining([d1, d2, d3]));
  });

  it('المحامي الخارجي: المصروف الفعلي مقابل الميزانية', async () => {
    const c = await company();
    const oc = (await call('POST', '/api/outside-counsel', { name: 'مكتب خارجي' }, c.token)).data.id;
    const cs = (await call('POST', '/api/cases', { case_number: 'م/1', court: 'محكمة', outside_counsel_id: oc, outside_budget: 10000 }, c.token)).data.id;
    await env.DB.prepare(`INSERT INTO expenses (office_id, expense_date, description, amount, total_amount, case_id) VALUES (?, '2027-01-01', 'أتعاب المكتب الخارجي', 12000, 12000, ?)`).bind(c.office_id, cs).run();
    const list = (await call('GET', '/api/outside-counsel', null, c.token)).data;
    expect(list[0]).toMatchObject({ total_budget: 10000, total_spent: 12000 });
  });
});

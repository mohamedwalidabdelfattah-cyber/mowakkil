// tests/real-estate.test.js
// حزمة العقارات (حسابات الشركات بس): مشروعات ووحدات ومشترين، وأقساط وشيكات، وقضايا الشيكات المرتدة، والتقرير.
import { describe, it, expect, beforeEach } from 'vitest';
import { env, SELF } from './setup.js';
import { clearAccessCache } from '../worker/lib/permissions.js';
import { checkRealEstate } from '../worker/services/notification-jobs.js';
import { buildSchedule, addMonths, nextChequeNo, detectUnitColumns, rowsToUnits, parseDate } from '../web/js/real-estate.js';

let n = 1700;
async function call(method, path, body, token, headers = {}) {
  const h = { 'content-type': 'application/json', ...headers };
  if (token) h.authorization = 'Bearer ' + token;
  const r = await SELF.fetch('https://x' + path, { method, headers: h, body: body ? JSON.stringify(body) : undefined });
  let data = null; try { data = await r.json(); } catch {}
  return { status: r.status, data: data?.data ?? data, error: data?.error };
}
const signup = (extra = {}) => (++n, call('POST', '/api/signup', {
  office_name: 'حساب ' + n, full_name: 'مدير ' + n, phone: '012' + String(53000000 + n * 7717), password: 'password123', country: 'EG', ...extra,
}, null, { 'cf-connecting-ip': '10.20.' + (n % 250) + '.1' }));
async function company() {
  const s = await signup({ org_type: 'company', org_size: 'team', sector: 'real_estate' });
  expect(s.status).toBe(201);
  return { office_id: s.data.office_id, token: s.data.token };
}
async function member(owner, role) {
  ++n;
  const phone = '015' + String(63000000 + n * 6113);
  const r = await call('POST', '/api/team', { full_name: 'عضو ' + n, phone, password: 'password123', role }, owner.token);
  expect(r.status).toBe(201);
  clearAccessCache();
  const l = await call('POST', '/api/auth/login', { email: phone, password: 'password123' });
  return { id: r.data.id, token: l.data.token };
}
beforeEach(() => { env.JWT_SECRET = 'test-jwt-secret'; clearAccessCache(); });

describe('حسابات العقارات (ملف مشترك)', () => {
  it('جدول الأقساط: المجموع بالظبط، والشهور، وأرقام الشيكات', () => {
    expect(addMonths('2027-01-31', 1)).toBe('2027-02-28');
    expect(addMonths('2027-11-15', 3)).toBe('2028-02-15');
    expect(nextChequeNo('000123', 5)).toBe('000128');
    const s = buildSchedule({ total: 1000000, down: 100000, downDate: '2027-01-01', count: 7, everyMonths: 3, start: '2027-04-01', kind: 'cheque', firstChequeNo: '0099', bank: 'بنك مصر' });
    expect(s.items).toHaveLength(8);
    expect(s.sum).toBe(1000000);
    expect(s.items[0]).toMatchObject({ kind: 'down', amount: 100000, due_date: '2027-01-01' });
    expect(s.items[2]).toMatchObject({ due_date: '2027-07-01', cheque_no: '0100', bank: 'بنك مصر' });
    expect(s.items[7].due_date).toBe('2028-10-01');
    expect(buildSchedule({ total: 100, down: 200, start: '2027-01-01', count: 1 }).error).toBeTruthy();
    expect(buildSchedule({ total: 100, start: '2027-01-01', count: 1, everyMonths: 5 }).error).toBeTruthy();
  });
  it('استيراد الوحدات: الأعمدة والتواريخ والتكرار', () => {
    const map = detectUnitColumns(['رقم الوحدة', 'العمارة', 'المساحة م2', 'السعر', 'اسم المشتري', 'الرقم القومي', 'تاريخ التعاقد']);
    expect(map).toMatchObject({ code: 0, building: 1, area: 2, price: 3, buyer_name: 4, buyer_national_id: 5, contract_date: 6 });
    expect(parseDate('15/3/2027')).toBe('2027-03-15');
    const { units, problems } = rowsToUnits([
      ['101', 'A', '120', '1,500,000', 'أحمد علي', '29001011234567', '1/2/2027'],
      ['101', 'A', '', '', '', '', ''],
      ['', 'B', '90', '', '', '', ''],
      ['102', 'A', '95', '', '', '', ''],
    ], map);
    expect(units).toHaveLength(2);
    expect(units[0]).toMatchObject({ code: '101', price: 1500000, status: 'sold', contract_date: '2027-02-01' });
    expect(units[1].status).toBe('available');
    expect(problems.map(p => p.row)).toEqual([3, 4]);
  });
});

describe('حزمة العقارات', () => {
  it('المكتب: 404، والمتدرب (المكلّف بيه بس) ممنوع، والسكرتير عرض بس', async () => {
    const f = await signup();
    expect((await call('GET', '/api/re/projects', null, f.data.token)).status).toBe(404);
    expect((await call('POST', '/api/re/projects', { name: 'x' }, f.data.token)).status).toBe(404);
    const c = await company();
    const tr = await member(c, 'trainee');
    expect((await call('GET', '/api/re/summary', null, tr.token)).status).toBe(403);
    const sec = await member(c, 'secretary');
    expect((await call('GET', '/api/re/projects', null, sec.token)).status).toBe(200);
    expect((await call('POST', '/api/re/projects', { name: 'x' }, sec.token)).status).toBe(403);
  });

  it('مشروع ← وحدات ← جدول أقساط ← تحصيل وارتداد ← قضايا بالجملة ← تقرير', async () => {
    const c = await company();
    const client = (await call('POST', '/api/clients', { name: 'شركة النخيل للتطوير' }, c.token)).data;
    const pr = await call('POST', '/api/re/projects', { name: 'كمبوند النخيل', location: 'التجمع', client_id: client.id }, c.token);
    expect(pr.status).toBe(201);
    const pid = pr.data.id;
    // حساب تاني ميشوفش
    const other = await company();
    expect((await call('GET', `/api/re/projects/${pid}`, null, other.token)).status).toBe(404);
    expect((await call('POST', '/api/re/units', { project_id: pid, code: '1' }, other.token)).status).toBe(400);

    const u1 = await call('POST', '/api/re/units', { project_id: pid, code: '101', building: 'A', price: 1200000, buyer_name: 'أحمد علي', buyer_address: 'مدينة نصر' }, c.token);
    expect(u1.status).toBe(201);
    expect((await call('POST', '/api/re/units', { project_id: pid, code: '101', building: 'a' }, c.token)).status).toBe(409);
    // استيراد: المتكرر بيتساب
    const imp = await call('POST', '/api/re/units/import', { project_id: pid, units: [
      { code: '101', building: 'A' }, { code: '102', building: 'A', buyer_name: 'منى سامي' }, { code: '103', building: 'A' }, { code: '', building: 'A' },
    ] }, c.token);
    expect(imp.status).toBe(201);
    expect(imp.data).toMatchObject({ created: 2 });
    expect(imp.data.skipped).toHaveLength(1);
    expect(imp.data.errors).toHaveLength(1);
    const u2 = (await call('GET', `/api/re/units?project_id=${pid}&q=منى`, null, c.token)).data.items[0];
    expect(u2.status).toBe('sold');

    // جدول أقساط: مقدم + 4 شيكات
    const sched = buildSchedule({ total: 1200000, down: 200000, downDate: '2020-01-01', count: 4, everyMonths: 3, start: '2020-04-01', kind: 'cheque', firstChequeNo: '500', bank: 'الأهلي' });
    const add = await call('POST', `/api/re/units/${u1.data.id}/payments`, { items: sched.items }, c.token);
    expect(add).toMatchObject({ status: 201, data: { created: 5 } });
    await call('POST', `/api/re/units/${u2.id}/payments`, { kind: 'cheque', amount: 50000, due_date: '2020-02-01', cheque_no: '9001', bank: 'مصر' }, c.token);

    const unit = (await call('GET', `/api/re/units/${u1.data.id}`, null, c.token)).data;
    expect(unit.payments).toHaveLength(5);
    expect(unit.project.client_name).toBe('شركة النخيل للتطوير');
    const [down, ch1, ch2, ch3] = unit.payments;
    expect((await call('PATCH', `/api/re/payments/${down.id}`, { status: 'paid' }, c.token)).status).toBe(200);
    expect((await call('POST', '/api/re/payments/status', { ids: [ch1.id, ch2.id], status: 'bounced', bounce_reason: 'لا يوجد رصيد' }, c.token)).data.updated).toBe(2);
    const u2pay = (await call('GET', `/api/re/units/${u2.id}`, null, c.token)).data.payments[0];
    await call('PATCH', `/api/re/payments/${u2pay.id}`, { status: 'bounced' }, c.token);

    const sum = (await call('GET', '/api/re/summary', null, c.token)).data;
    expect(sum).toMatchObject({ projects: 1, units: 3, bounced_open: 3, overdue: 2 });
    expect((await call('GET', '/api/re/payments?filter=bounced_open', null, c.token)).data.items).toHaveLength(3);

    // الملخص اليومي: إشعار واحد للشركة، ومرة في اليوم
    expect(await checkRealEstate(env)).toBeGreaterThanOrEqual(1);
    await checkRealEstate(env);
    const nd = await env.DB.prepare(`SELECT COUNT(*) AS n FROM notifications WHERE office_id = ? AND type = 're_payments_due'`).bind(c.office_id).first();
    expect(nd.n).toBe(1);

    // قضايا بالجملة: قضية لكل مشتري (أحمد: شيكين، منى: شيك) + شيك مش مرتد بيتساب
    const cs = await call('POST', '/api/re/cases', { payment_ids: [ch1.id, ch2.id, u2pay.id, ch3.id] }, c.token);
    expect(cs.status).toBe(201);
    expect(cs.data.created).toHaveLength(2);
    expect(cs.data.skipped).toBe(1);
    const ahmed = cs.data.created.find(x => x.buyer_name === 'أحمد علي');
    expect(ahmed).toMatchObject({ cheques: 2, amount: 500000 });
    const kase = await env.DB.prepare('SELECT client_id, opponent_name, case_type, degree, claim_amount, subject FROM cases WHERE id = ?').bind(ahmed.case_id).first();
    expect(kase).toMatchObject({ client_id: client.id, opponent_name: 'أحمد علي', case_type: 'شيكات وإيصالات أمانة', degree: 'جنح', claim_amount: 500000 });
    expect(kase.subject).toContain('500');
    expect((await call('GET', `/api/cases/${ahmed.case_id}/profile`, null, c.token)).status).toBe(200);
    // مرة تانية: مفيش حاجة تتعمل
    expect((await call('POST', '/api/re/cases', { payment_ids: [ch1.id] }, c.token)).status).toBe(400);
    // الشيك اللي ليه قضية ميرجعش مستحق
    expect((await call('PATCH', `/api/re/payments/${ch1.id}`, { status: 'pending' }, c.token)).status).toBe(400);

    const rep = (await call('GET', `/api/re/report?project_id=${pid}`, null, c.token)).data;
    expect(rep.projects[0]).toMatchObject({ units_total: 3, collected: 200000, bounced: 3, bounced_cased: 3 });
    expect(rep.projects[0].units.sold).toBe(2);
    expect(rep.aging.d90plus).toBeGreaterThan(0);

    // حذف المشروع ناعم: كل الوحدات والأقساط بتختفي
    expect((await call('DELETE', `/api/re/projects/${pid}`, null, c.token)).status).toBe(200);
    expect((await call('GET', '/api/re/summary', null, c.token)).data).toMatchObject({ projects: 0, units: 0, bounced_open: 0 });
  });

  it('التراجع عن الاستيراد: الوحدات اللي اتسجل عليها أقساط بتفضل', async () => {
    const c = await company();
    const pid = (await call('POST', '/api/re/projects', { name: 'برج النيل' }, c.token)).data.id;
    const imp = (await call('POST', '/api/re/units/import', { project_id: pid, units: [{ code: '1' }, { code: '2' }, { code: '3' }] }, c.token)).data;
    const u = (await call('GET', `/api/re/units?project_id=${pid}&q=2`, null, c.token)).data.items.find(x => x.code === '2');
    await call('POST', `/api/re/units/${u.id}/payments`, { kind: 'installment', amount: 1000, due_date: '2030-01-01' }, c.token);
    expect((await call('DELETE', `/api/re/units/import/${imp.batch}`, null, c.token)).data.removed).toBe(2);
    expect((await call('GET', `/api/re/units?project_id=${pid}`, null, c.token)).data.items.map(x => x.code)).toEqual(['2']);
  });
});

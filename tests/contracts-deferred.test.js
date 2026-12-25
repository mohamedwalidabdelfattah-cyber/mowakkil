// tests/contracts-deferred.test.js
// المؤجل من سجل العقود: الاستيراد من إكسل، ومواعيد العقود في الأجندة وملف التقويم، ومستويات الاعتماد.
// المكاتب (firm) مالهاش أي فرق.
import { describe, it, expect, beforeEach } from 'vitest';
import { env, SELF } from './setup.js';
import { clearAccessCache } from '../worker/lib/permissions.js';
import { detectContractColumns, rowsToContracts, parseAmount, parseContractType } from '../web/js/contract-import.js';

let n = 900;
async function call(method, path, body, token, headers = {}) {
  const h = { 'content-type': 'application/json', ...headers };
  if (token) h.authorization = 'Bearer ' + token;
  const r = await SELF.fetch('https://x' + path, { method, headers: h, body: body ? JSON.stringify(body) : undefined });
  let data = null; try { data = await r.json(); } catch {}
  return { status: r.status, data: data?.data ?? data, error: data?.error };
}
const signup = (extra = {}) => (++n, call('POST', '/api/signup', {
  office_name: 'حساب ' + n, full_name: 'مدير ' + n, phone: '012' + String(51000000 + n * 7717), password: 'password123', country: 'EG', ...extra,
}, null, { 'cf-connecting-ip': '10.9.' + (n % 250) + '.1' }));
async function company() {
  const s = await signup({ org_type: 'company', org_size: 'team', sector: 'real_estate' });
  expect(s.status).toBe(201);
  return { office_id: s.data.office_id, token: s.data.token, user_id: s.data.user?.id };
}
async function member(owner, role = 'lawyer') {
  ++n;
  const phone = '015' + String(61000000 + n * 6113);
  const r = await call('POST', '/api/team', { full_name: 'عضو ' + n, phone, password: 'password123', role }, owner.token);
  expect(r.status).toBe(201);
  clearAccessCache();
  const l = await call('POST', '/api/auth/login', { email: phone, password: 'password123' });
  expect(l.status).toBe(200);
  return { id: r.data.id, token: l.data.token };
}
beforeEach(() => { env.JWT_SECRET = 'test-jwt-secret'; clearAccessCache(); });

describe('قراءة ملف العقود (ملف مشترك)', () => {
  it('الأعمدة بتتعرف لوحدها، والتواريخ والمبالغ والمكرر', () => {
    const headers = ['م', 'عنوان العقد', 'نوع العقد', 'الطرف الثاني', 'قيمة العقد', 'تاريخ البداية', 'تاريخ الانتهاء', 'مدة الإخطار', 'الحالة', 'الشركة التابعة'];
    const map = detectContractColumns(headers);
    expect(map).toMatchObject({ title: 1, contract_type: 2, counterparty: 3, value: 4, start_date: 5, end_date: 6, notice_days: 7, status: 8, client_name: 9 });
    const rows = [
      [1, 'إيجار مقر', 'إيجار', 'شركة النور', '١٢٠,٠٠٠', '1/1/2027', '31/12/2027', '60', 'ساري', 'الشركة الأم'],
      [2, 'توريد', 'توريد', 'المورد', 'abc', '2027-02-01', 'مش تاريخ', '', 'غريبة', ''],
      [3, '', 'بيع', 'x', '', '', '', '', '', ''],
      [4, 'مقاولة', 'مقاولات', 'المقاول', 50000, '2027-05-01', '2027-01-01', '', '', ''],
      [5, 'إيجار مقر', 'إيجار', 'شركة النور', '', '', '31/12/2027', '', '', ''],
      ['', '', '', '', '', '', '', '', '', ''],
    ];
    const { records, problems } = rowsToContracts(rows, map);
    expect(records).toHaveLength(2);
    expect(records[0]).toMatchObject({ row: 2, title: 'إيجار مقر', contract_type: 'lease', value: 120000, start_date: '2027-01-01', end_date: '2027-12-31', notice_days: 60, auto_renew: 1, status: 'active', client_name: 'الشركة الأم' });
    expect(records[1]).toMatchObject({ row: 3, contract_type: 'supply', start_date: '2027-02-01', status: 'active' });
    expect(records[1].value).toBeUndefined();
    const byRow = Object.fromEntries(problems.map(p => [p.row, p]));
    expect(byRow[3].warnings.length).toBe(3); // قيمة + تاريخ + حالة
    expect(byRow[4].errors).toContain('مفيش عنوان');
    expect(byRow[5].errors).toContain('تاريخ النهاية قبل البداية');
    expect(byRow[6].errors).toContain('مكرر في نفس الملف');
    expect(parseAmount('1,500.50')).toBe(1500.5);
    expect(parseContractType('عقد عمل')).toBe('employment');
    expect(parseContractType('حاجة تانية')).toBe('other');
  });
});

describe('استيراد العقود', () => {
  it('المكتب: 404 — ومفيش أي مسار جديد', async () => {
    const f = await signup();
    expect((await call('POST', '/api/contracts/import', { records: [{ title: 'x' }] }, f.data.token)).status).toBe(404);
    expect((await call('GET', '/api/contracts/imports', null, f.data.token)).status).toBe(404);
  });

  it('بيتحفظ على دفعات، والمكرر بيتخطى، والجهات بتتربط أو تتضاف، والتراجع بيشيل الدفعة', async () => {
    const c = await company();
    const parent = (await call('POST', '/api/clients', { name: 'الشركة الأم', entity_type: 'subsidiary' }, c.token)).data.id;
    await call('POST', '/api/contracts', { title: 'قديم', counterparty: 'س', end_date: '2027-06-30' }, c.token);
    const big = Array.from({ length: 201 }, (_, i) => ({ row: i + 2, title: 'ع' + i }));
    expect((await call('POST', '/api/contracts/import', { records: big }, c.token)).status).toBe(400);

    const records = [
      { row: 2, title: 'إيجار مقر', contract_type: 'lease', client_name: 'الشركة الأم', counterparty: 'النور', value: 120000, start_date: '2027-01-01', end_date: '2027-12-31', notice_days: 60, auto_renew: 1, status: 'active' },
      { row: 3, title: 'توريد', client_name: 'جهة جديدة', end_date: '2027-03-01', status: 'review' },
      { row: 4, title: 'قديم', counterparty: 'س', end_date: '2027-06-30' },
      { row: 5, title: 'غلط', end_date: '2027-99-01' },
      { row: 6, title: 'بالعكس', start_date: '2027-05-01', end_date: '2027-01-01' },
    ];
    const r = await call('POST', '/api/contracts/import', { batch: 'imp_test01', create_entities: true, records }, c.token);
    expect(r.status).toBe(200);
    expect(r.data.batch).toBe('imp_test01');
    expect(r.data.created).toBe(2);
    expect(r.data.entities_created).toBe(1);
    expect(r.data.skipped.map(s => s.row)).toEqual([4, 5, 6]);
    expect(r.data.skipped[0].reason).toContain('قبل كده');

    const list = (await call('GET', '/api/contracts?filter=', null, c.token)).data.items;
    const lease = list.find(k => k.title === 'إيجار مقر');
    expect(lease.client_id).toBe(parent);
    expect(lease.notice_date).toBe('2027-11-01');
    expect(list.find(k => k.title === 'توريد').status).toBe('review');
    const ev = await env.DB.prepare(`SELECT COUNT(*) AS n FROM contract_events WHERE action = 'import' AND office_id = ?`).bind(c.office_id).first();
    expect(ev.n).toBe(2);

    // نفس الملف تاني: كله مكرر
    const again = await call('POST', '/api/contracts/import', { records: records.slice(0, 2) }, c.token);
    expect(again.data.created).toBe(0);
    expect(again.data.skipped).toHaveLength(2);

    // من غير إضافة جهات: العقد بيتسجل من غير جهة والاسم بيرجع
    const nx = await call('POST', '/api/contracts/import', { records: [{ row: 2, title: 'خدمات', client_name: 'مش موجودة' }] }, c.token);
    expect(nx.data.created).toBe(1);
    expect(nx.data.unmatched_entities).toEqual(['مش موجودة']);

    const batches = (await call('GET', '/api/contracts/imports', null, c.token)).data;
    expect(batches.find(b => b.batch === 'imp_test01').n).toBe(2);

    // حساب تاني ميقدرش يتراجع عن دفعة مش بتاعته
    const other = await company();
    expect((await call('DELETE', '/api/contracts/import/imp_test01', null, other.token)).status).toBe(404);
    // عضو من غير صلاحية حذف
    const lw = await member(c, 'trainee');
    expect([403, 404]).toContain((await call('DELETE', '/api/contracts/import/imp_test01', null, lw.token)).status);

    const u = await call('DELETE', '/api/contracts/import/imp_test01', null, c.token);
    expect(u.status).toBe(200);
    expect(u.data.removed).toBe(2);
    const after = (await call('GET', '/api/contracts?filter=', null, c.token)).data.items.map(k => k.title);
    expect(after).toContain('قديم');
    expect(after).not.toContain('إيجار مقر');
    expect((await call('DELETE', '/api/contracts/import/imp_test01', null, c.token)).status).toBe(404);
  });
});

describe('مواعيد العقود في الأجندة وملف التقويم', () => {
  it('الشركة بتشوف النهاية وآخر يوم إخطار (للقراءة) — والسري مخفي — والمكتب مفيش', async () => {
    const c = await company();
    const a = (await call('POST', '/api/contracts', { title: 'عقد الأمن', counterparty: 'شركة الحراسة', start_date: '2027-01-01', end_date: '2027-06-30', auto_renew: 1, notice_days: 30, status: 'active' }, c.token)).data.id;
    await call('POST', '/api/contracts', { title: 'سري جداً', end_date: '2027-06-15', status: 'active', confidential: 1 }, c.token);
    await call('POST', '/api/contracts', { title: 'منتهي', end_date: '2027-06-10', status: 'active' }, c.token).then(r => call('POST', `/api/contracts/${r.data.id}/status`, { to: 'expired' }, c.token));

    const ev = (await call('GET', '/api/calendar/events?from=2027-05-01&to=2027-07-31', null, c.token)).data;
    const ks = ev.filter(e => e.category === 'contract');
    expect(ks).toHaveLength(3);
    expect(ks.map(e => e.id)).toEqual(expect.arrayContaining([`contract-${a}-end`, `contract-${a}-notice`]));
    expect(ks.every(e => e.isReadOnly && e.calendarId === 'contracts')).toBe(true);
    expect(ks.find(e => e.id === `contract-${a}-notice`).start).toBe('2027-05-31');
    expect(ks.some(e => e.title.includes('منتهي'))).toBe(false);
    expect((await call('GET', '/api/calendar/events?from=2027-05-01&to=2027-07-31&type=contract', null, c.token)).data).toHaveLength(3);

    const lw = await member(c);
    const evL = (await call('GET', '/api/calendar/events?from=2027-05-01&to=2027-07-31', null, lw.token)).data.filter(e => e.category === 'contract');
    expect(evL).toHaveLength(2);
    expect(evL.some(e => e.title.includes('سري'))).toBe(false);

    // ملف التقويم (ICS)
    const made = (await call('POST', '/api/calendar-feed', {}, c.token)).data;
    const ics = (await (await SELF.fetch('https://x' + new URL(made.url).pathname)).text()).replace(/\r\n /g, '');
    expect(ics).toContain(`contract-end-${a}@mowakkil`);
    expect(ics).toContain(`contract-notice-${a}@mowakkil`);
    expect(ics).toContain('عقد الأمن');
    expect(ics).not.toContain('شركة الحراسة'); // «إخفاء الأسماء» شغال افتراضي

    const f = await signup();
    const evF = (await call('GET', '/api/calendar/events?from=2027-05-01&to=2027-07-31', null, f.data.token)).data;
    expect(evF.some(e => e.category === 'contract')).toBe(false);
  });
});

describe('مستويات الاعتماد', () => {
  it('اختيارية: من غير مستويات زي الأول، ومعاها كل مستوى لصاحبه بالترتيب', async () => {
    const c = await company();
    const a1 = await member(c, 'lawyer');
    const a2 = await member(c, 'lawyer');
    const outsider = await company();

    expect((await call('PATCH', '/api/settings', { contract_approval_chain: [{ label: 'x', user_id: 999999 }] }, c.token)).status).toBe(400);
    expect((await call('PATCH', '/api/settings', { contract_approval_chain: [{ label: 'x', user_id: outsider.user_id }] }, c.token)).status).toBe(400);
    expect((await call('PATCH', '/api/settings', { contract_approval_chain: [{ label: '', user_id: a1.id }] }, c.token)).status).toBe(400);
    expect((await call('PATCH', '/api/settings', { contract_approval_chain: Array(4).fill({ label: 'x', user_id: a1.id }) }, c.token)).status).toBe(400);
    expect([403, 404]).toContain((await call('PATCH', '/api/settings', { contract_approval_chain: [] }, a1.token)).status);

    // من غير مستويات: المحامي مش بيعتمد (زي الأول)
    const k0 = (await call('POST', '/api/contracts', { title: 'عادي', status: 'review' }, c.token)).data.id;
    expect((await call('POST', `/api/contracts/${k0}/status`, { to: 'approved' }, a1.token)).status).toBe(403);

    expect((await call('PATCH', '/api/settings', { contract_approval_chain: [{ label: 'المستشار القانوني', user_id: a1.id }, { label: 'المدير المالي', user_id: a2.id }] }, c.token)).status).toBe(200);
    clearAccessCache();
    const k = (await call('POST', '/api/contracts', { title: 'توريد كبير' }, c.token)).data.id;
    expect((await call('POST', `/api/contracts/${k}/status`, { to: 'review' }, c.token)).status).toBe(200);
    const nt = await env.DB.prepare(`SELECT user_id FROM notifications WHERE type = 'contract_approval' AND reference_id = ?`).bind(k).all();
    expect(nt.results.map(x => x.user_id)).toEqual([a1.id]);

    let d = (await call('GET', `/api/contracts/${k}`, null, a2.token)).data;
    expect(d.approval).toMatchObject({ step: 0, total: 2 });
    expect(d.can_approve).toBe(false);
    expect((await call('POST', `/api/contracts/${k}/status`, { to: 'approved' }, a2.token)).status).toBe(403);
    expect((await call('GET', `/api/contracts/${k}`, null, a1.token)).data.can_approve).toBe(true);

    const s1 = await call('POST', `/api/contracts/${k}/status`, { to: 'approved' }, a1.token);
    expect(s1.status).toBe(200);
    expect(s1.data).toMatchObject({ status: 'review', approval_step: 1 });
    expect((await call('POST', `/api/contracts/${k}/status`, { to: 'approved' }, a1.token)).status).toBe(403);
    d = (await call('GET', `/api/contracts/${k}`, null, a2.token)).data;
    expect(d.approval.steps[0].done).toBe(true);
    expect(d.can_approve).toBe(true);

    // رجع للمسودة: الاعتمادات بتبدأ من الأول
    expect((await call('POST', `/api/contracts/${k}/status`, { to: 'draft' }, c.token)).status).toBe(200);
    expect((await call('POST', `/api/contracts/${k}/status`, { to: 'review' }, c.token)).status).toBe(200);
    expect((await call('GET', `/api/contracts/${k}`, null, c.token)).data.approval.step).toBe(0);
    expect((await call('POST', `/api/contracts/${k}/status`, { to: 'approved' }, a2.token)).status).toBe(403);

    // مالك الحساب يقدر يعتمد بدل أي مستوى
    expect((await call('POST', `/api/contracts/${k}/status`, { to: 'approved' }, c.token)).data.approval_step).toBe(1);
    const fin = await call('POST', `/api/contracts/${k}/status`, { to: 'approved' }, a2.token);
    expect(fin.status).toBe(200);
    expect(fin.data.status).toBe('approved');
    const evs = await env.DB.prepare(`SELECT action FROM contract_events WHERE contract_id = ? ORDER BY id`).bind(k).all();
    expect(evs.results.filter(e => e.action === 'approve_step')).toHaveLength(2);

    // الرجوع لاعتماد واحد
    expect((await call('PATCH', '/api/settings', { contract_approval_chain: [] }, c.token)).status).toBe(200);
    const st = await env.DB.prepare('SELECT contract_approval_chain FROM office_settings WHERE office_id = ?').bind(c.office_id).first();
    expect(st.contract_approval_chain).toBeNull();
  });
});

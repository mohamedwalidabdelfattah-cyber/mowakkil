// tests/finance-integrity.test.js
// مراجعة 2026-12-20: عزل المكاتب في الإضافة + سلامة أرقام الفلوس (البنود 1 لـ 6 في docs/AUDIT-2026-12-20.md)
import { describe, it, expect, beforeEach } from 'vitest';
import { env, SELF } from './setup.js';

const SETUP_KEY = 'test-setup-key';
const TODAY = new Date().toISOString().slice(0, 10);
const MONTH = TODAY.slice(0, 7);

async function login(email) {
  const r = await SELF.fetch('https://x/api/auth/login', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password: 'password123' }),
  });
  return (await r.json()).token;
}

async function officeA() {
  const r = await SELF.fetch('https://x/api/auth/setup', {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-setup-key': SETUP_KEY },
    body: JSON.stringify({ office_name: 'A', email: 'a@a.com', password: 'password123' }),
  });
  const d = await r.json();
  await env.DB.prepare(`INSERT OR REPLACE INTO subscriptions (office_id, plan, status) VALUES (?, 'pro', 'active')`).bind(d.office_id).run();
  return { office_id: d.office_id, token: await login('a@a.com') };
}

async function officeB() {
  await env.DB.prepare(`INSERT INTO offices (name, status) VALUES ('B', 'active')`).run();
  const off = await env.DB.prepare(`SELECT id FROM offices WHERE name='B'`).first();
  const { hashPassword } = await import('../worker/lib/crypto.js');
  const { hash, salt } = await hashPassword('password123');
  await env.DB.prepare(`INSERT INTO users (office_id, email, password_hash, salt, role) VALUES (?,?,?,?,?)`)
    .bind(off.id, 'b@b.com', hash, salt, 'admin').run();
  await env.DB.prepare(`INSERT OR REPLACE INTO subscriptions (office_id, plan, status) VALUES (?, 'pro', 'active')`).bind(off.id).run();
  return { office_id: off.id, token: await login('b@b.com') };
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

async function seedClientCase(call, name = 'موكل أ') {
  const c = await call('POST', '/api/clients', { name, phone: '01011112222' });
  const clientId = c.data.id ?? c.data.client_id;
  const k = await call('POST', '/api/cases', { client_id: clientId, case_number: '1/2026', court: 'محكمة', type: 'مدني' });
  const caseId = k.data.id ?? k.data.case_id;
  return { clientId, caseId };
}

beforeEach(() => {
  env.SETUP_KEY = SETUP_KEY;
  env.JWT_SECRET = 'test-jwt-secret';
});

describe('cross-office references on create', () => {
  it('office B cannot attach fees/payments/expenses/tasks/invoices to office A records', async () => {
    const a = await officeA();
    const A = api(a.token);
    const { clientId, caseId } = await seedClientCase(A);
    expect(clientId).toBeTruthy();
    expect(caseId).toBeTruthy();

    const b = await officeB();
    const B = api(b.token);

    const tries = [
      ['POST', '/api/fees', { client_id: clientId, case_id: caseId, amount_due: 777 }],
      ['POST', '/api/fees', { client_id: clientId, amount_due: 777 }],
      ['POST', '/api/payments', { client_id: clientId, amount: 100, payment_date: TODAY }],
      ['POST', '/api/expenses', { description: 'x', amount: 50, expense_date: TODAY, case_id: caseId }],
      ['POST', '/api/tasks', { title: 'x', case_id: caseId }],
      ['POST', '/api/invoices', { client_id: clientId, issue_date: TODAY, lines: [{ description: 'x', amount: 100 }] }],
    ];
    for (const [m, p, body] of tries) {
      const r = await B(m, p, body);
      expect([400, 403, 404], `${p} ${JSON.stringify(body)}`).toContain(r.status);
    }

    // ولا حاجة من بيانات A ظهرت عند B
    for (const p of ['/api/fees', '/api/payments', '/api/tasks', '/api/invoices', '/api/notifications']) {
      const r = await B('GET', p);
      expect(JSON.stringify(r.data || '')).not.toContain('موكل أ');
    }
  });

  it('a case of another client in the same office is refused', async () => {
    const a = await officeA();
    const A = api(a.token);
    const one = await seedClientCase(A, 'الأول');
    const two = await A('POST', '/api/clients', { name: 'التاني' });
    const r = await A('POST', '/api/fees', { client_id: two.data.id ?? two.data.client_id, case_id: one.caseId, amount_due: 100 });
    expect(r.status).toBe(400);
  });

  it('same-office references still work', async () => {
    const a = await officeA();
    const A = api(a.token);
    const { clientId, caseId } = await seedClientCase(A);
    expect((await A('POST', '/api/fees', { client_id: clientId, case_id: caseId, amount_due: 1000 })).status).toBe(201);
    expect((await A('POST', '/api/tasks', { title: 'مذكرة', case_id: caseId })).status).toBe(201);
  });
});

describe('money integrity', () => {
  it('fee created with amount_paid gets a real payment and receipt (not a bare number)', async () => {
    const a = await officeA();
    const A = api(a.token);
    const { clientId, caseId } = await seedClientCase(A);
    const f = await A('POST', '/api/fees', { client_id: clientId, case_id: caseId, amount_due: 5000, amount_paid: 2000 });
    expect(f.status).toBe(201);
    const fee = await env.DB.prepare('SELECT amount_paid, status FROM fees WHERE id = ?').bind(f.data.id).first();
    const pays = await env.DB.prepare('SELECT amount, receipt_number FROM payments WHERE fee_id = ?').bind(f.data.id).all();
    expect(pays.results.length).toBe(1);
    expect(pays.results[0].amount).toBe(2000);
    expect(pays.results[0].receipt_number).toBeTruthy();
    expect(fee.amount_paid).toBe(2000);
    expect(fee.status).toBe('مدفوع جزئياً');
  });

  it('refuses paying more than what is left on a fee, and paying a fully paid fee', async () => {
    const a = await officeA();
    const A = api(a.token);
    const { clientId } = await seedClientCase(A);
    const f = await A('POST', '/api/fees', { client_id: clientId, amount_due: 10000 });
    expect((await A('POST', '/api/payments', { fee_id: f.data.id, amount: 50000, payment_date: TODAY })).status).toBe(400);
    expect((await A('POST', '/api/payments', { fee_id: f.data.id, amount: 10000, payment_date: TODAY })).status).toBe(201);
    expect((await A('POST', '/api/payments', { fee_id: f.data.id, amount: 1, payment_date: TODAY })).status).toBe(400);
    const fee = await env.DB.prepare('SELECT amount_paid FROM fees WHERE id = ?').bind(f.data.id).first();
    expect(fee.amount_paid).toBe(10000);
  });

  it('refuses payments on draft or fully paid invoices, and over the invoice remainder', async () => {
    const a = await officeA();
    const A = api(a.token);
    const { clientId } = await seedClientCase(A);
    const inv = await A('POST', '/api/invoices', { client_id: clientId, issue_date: TODAY, lines: [{ description: 'أتعاب', amount: 1000 }] });
    expect(inv.status).toBe(201);
    const id = inv.data.id;
    await env.DB.prepare(`UPDATE invoices SET status = 'مسودة' WHERE id = ?`).bind(id).run();
    expect((await A('POST', '/api/payments', { invoice_id: id, amount: 100, payment_date: TODAY })).status).toBe(400);

    await env.DB.prepare(`UPDATE invoices SET status = 'مرسلة' WHERE id = ?`).bind(id).run();
    const total = (await env.DB.prepare('SELECT total FROM invoices WHERE id = ?').bind(id).first()).total;
    expect((await A('POST', '/api/payments', { invoice_id: id, amount: total + 500, payment_date: TODAY })).status).toBe(400);
    expect((await A('POST', '/api/payments', { invoice_id: id, amount: total, payment_date: TODAY })).status).toBe(201);
    expect((await A('POST', '/api/payments', { invoice_id: id, amount: 10, payment_date: TODAY })).status).toBe(400);
  });

  it('refuses impossible payment dates and payments attached to nothing', async () => {
    const a = await officeA();
    const A = api(a.token);
    const { clientId } = await seedClientCase(A);
    expect((await A('POST', '/api/payments', { client_id: clientId, amount: 100, payment_date: 'not-a-date' })).status).toBe(400);
    expect((await A('POST', '/api/payments', { client_id: clientId, amount: 100, payment_date: '2026-02-30' })).status).toBe(400);
    expect((await A('POST', '/api/payments', { amount: 100, payment_date: TODAY })).status).toBe(400);
    expect((await A('POST', '/api/payments', { client_id: clientId, amount: 100, payment_date: TODAY })).status).toBe(201);
  });

  it('receipt numbers are never reused after a receipt is deleted', async () => {
    const a = await officeA();
    const A = api(a.token);
    const { clientId } = await seedClientCase(A);
    const nums = [];
    for (let i = 0; i < 3; i++) {
      const r = await A('POST', '/api/payments', { client_id: clientId, amount: 100, payment_date: TODAY });
      expect(r.status).toBe(201);
      nums.push(r.data.receipt_number ?? (await env.DB.prepare('SELECT receipt_number FROM payments WHERE id = ?').bind(r.data.id).first()).receipt_number);
    }
    const last = await env.DB.prepare('SELECT id FROM payments WHERE receipt_number = ?').bind(nums[2]).first();
    expect((await A('DELETE', `/api/payments/${last.id}`)).status).toBe(200);
    const again = await A('POST', '/api/payments', { client_id: clientId, amount: 100, payment_date: TODAY });
    const n4 = again.data.receipt_number ?? (await env.DB.prepare('SELECT receipt_number FROM payments WHERE id = ?').bind(again.data.id).first()).receipt_number;
    expect(nums).not.toContain(n4);
    expect(new Set(nums).size).toBe(3);
  });

  it('monthly report counts actual payments by payment date and includes office expenses', async () => {
    const a = await officeA();
    const A = api(a.token);
    const { clientId } = await seedClientCase(A);
    // أتعاب ميعادها الشهر الجاي بس اتدفع منها النهارده
    const f = await A('POST', '/api/fees', { client_id: clientId, amount_due: 5000, due_date: '2099-01-01' });
    expect((await A('POST', '/api/payments', { fee_id: f.data.id, amount: 1500, payment_date: TODAY })).status).toBe(201);
    const e = await A('POST', '/api/expenses', { description: 'إيجار', amount: 400, expense_date: TODAY });
    expect(e.status).toBe(201);

    const rep = await A('GET', `/api/reports/monthly?month=${MONTH}`);
    expect(rep.status).toBe(200);
    expect(rep.data.fees_paid).toBe(1500);
    expect(rep.data.salaries + rep.data.expenses).toBe(400);
    expect(rep.data.net).toBe(1100);

    const cash = await A('GET', `/api/fees/cash-summary?from=${MONTH}-01&to=${MONTH}-31`);
    expect(cash.data.collected).toBe(rep.data.fees_paid);
    const st = await A('GET', `/api/payments/stats?from=${MONTH}-01&to=${MONTH}-31`);
    expect(st.data.totals.total_collected).toBe(rep.data.fees_paid);
  });
});

// ============================================================
// الجولة التانية (docs/AUDIT-2-FINANCE-2026-12-20.md)
// ============================================================
async function plus(officeId) {
  await env.DB.prepare(`UPDATE subscriptions SET plan = 'plus', status = 'active' WHERE office_id = ?`).bind(officeId).run();
}
const inDays = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);

describe('finance round 2', () => {
  it('1. a fee with payments cannot be deleted (and its money stays)', async () => {
    const a = await officeA(); const A = api(a.token);
    const { clientId } = await seedClientCase(A);
    const f = await A('POST', '/api/fees', { client_id: clientId, amount_due: 5000 });
    expect((await A('POST', '/api/payments', { fee_id: f.data.id, amount: 2000, payment_date: TODAY })).status).toBe(201);
    expect((await A('DELETE', `/api/fees/${f.data.id}`)).status).toBe(400);
    const n = await env.DB.prepare('SELECT COUNT(*) AS n FROM payments WHERE fee_id = ?').bind(f.data.id).first();
    expect(n.n).toBe(1);
    // من غير دفعات الحذف عادي
    const g = await A('POST', '/api/fees', { client_id: clientId, amount_due: 100 });
    expect((await A('DELETE', `/api/fees/${g.data.id}`)).status).toBe(200);
  });

  it('2. editing a payment cannot push it over what is left', async () => {
    const a = await officeA(); const A = api(a.token);
    const { clientId } = await seedClientCase(A);
    const f = await A('POST', '/api/fees', { client_id: clientId, amount_due: 10000 });
    const p = await A('POST', '/api/payments', { fee_id: f.data.id, amount: 4000, payment_date: TODAY });
    expect((await A('PATCH', `/api/payments/${p.data.id}`, { amount: 15000 })).status).toBe(400);
    expect((await A('PATCH', `/api/payments/${p.data.id}`, { amount: 10000 })).status).toBe(200);
    const fee = await env.DB.prepare('SELECT amount_paid FROM fees WHERE id = ?').bind(f.data.id).first();
    expect(fee.amount_paid).toBe(10000);
  });

  it('3+4. two invoices on one fee do not share the same money, and tax is not fee paid', async () => {
    const a = await officeA(); const A = api(a.token);
    const { clientId } = await seedClientCase(A);
    const f = await A('POST', '/api/fees', { client_id: clientId, amount_due: 10000 });
    const i1 = await A('POST', '/api/invoices', { fee_id: f.data.id, issue_date: TODAY, status: 'مرسلة', tax_rate: 14, lines: [{ description: 'أتعاب', amount: 10000 }] });
    const i2 = await A('POST', '/api/invoices', { fee_id: f.data.id, issue_date: TODAY, status: 'مرسلة', lines: [{ description: 'تانية', amount: 5000 }] });
    expect((await A('POST', '/api/payments', { invoice_id: i1.data.id, amount: 11400, payment_date: TODAY })).status).toBe(201);
    const inv1 = await env.DB.prepare('SELECT paid_amount, status FROM invoices WHERE id = ?').bind(i1.data.id).first();
    const inv2 = await env.DB.prepare('SELECT paid_amount, status FROM invoices WHERE id = ?').bind(i2.data.id).first();
    expect(inv1.paid_amount).toBe(11400);
    expect(inv2.paid_amount).toBe(0);
    expect(inv2.status).toBe('مرسلة');
    const fee = await env.DB.prepare('SELECT amount_paid FROM fees WHERE id = ?').bind(f.data.id).first();
    expect(fee.amount_paid).toBe(10000);
  });

  it('fee-level payments are spread over linked invoices oldest first', async () => {
    const a = await officeA(); const A = api(a.token);
    const { clientId } = await seedClientCase(A);
    const f = await A('POST', '/api/fees', { client_id: clientId, amount_due: 3000 });
    const i1 = await A('POST', '/api/invoices', { fee_id: f.data.id, issue_date: TODAY, status: 'مرسلة', lines: [{ description: 'أ', amount: 1000 }] });
    const i2 = await A('POST', '/api/invoices', { fee_id: f.data.id, issue_date: TODAY, status: 'مرسلة', lines: [{ description: 'ب', amount: 2000 }] });
    expect((await A('POST', '/api/payments', { fee_id: f.data.id, amount: 1500, payment_date: TODAY })).status).toBe(201);
    const p1 = await env.DB.prepare('SELECT paid_amount FROM invoices WHERE id = ?').bind(i1.data.id).first();
    const p2 = await env.DB.prepare('SELECT paid_amount FROM invoices WHERE id = ?').bind(i2.data.id).first();
    expect(p1.paid_amount).toBe(1000);
    expect(p2.paid_amount).toBe(500);
  });

  it('5. an invoice with payments cannot be cancelled', async () => {
    const a = await officeA(); const A = api(a.token);
    const { clientId } = await seedClientCase(A);
    const i = await A('POST', '/api/invoices', { client_id: clientId, issue_date: TODAY, status: 'مرسلة', lines: [{ description: 'x', amount: 1000 }] });
    expect((await A('POST', '/api/payments', { invoice_id: i.data.id, amount: 500, payment_date: TODAY })).status).toBe(201);
    expect((await A('PATCH', `/api/invoices/${i.data.id}`, { status: 'ملغاة' })).status).toBe(400);
    const j = await A('POST', '/api/invoices', { client_id: clientId, issue_date: TODAY, status: 'مرسلة', lines: [{ description: 'y', amount: 1000 }] });
    expect((await A('PATCH', `/api/invoices/${j.data.id}`, { status: 'ملغاة' })).status).toBe(200);
  });

  it('6+7. trust expenses cannot overdraw the trust and are not office expenses', async () => {
    const a = await officeA(); const A = api(a.token); await plus(a.office_id);
    const { clientId } = await seedClientCase(A);
    expect((await A('POST', '/api/fees/trust', { client_id: clientId, kind: 'deposit', amount: 5000, date: TODAY })).status).toBe(201);
    const e = await A('POST', '/api/expenses', { description: 'رسوم', amount: 3000, expense_date: TODAY, client_id: clientId, paid_from_trust: 1 });
    expect(e.status).toBe(201);
    expect((await A('PATCH', `/api/expenses/${e.data.id}`, { amount: 9000 })).status).toBe(400);
    expect((await A('PATCH', `/api/expenses/${e.data.id}`, { amount: 5000 })).status).toBe(200);
    const cash = await A('GET', `/api/fees/cash-summary?from=${MONTH}-01&to=${MONTH}-31`);
    expect(cash.data.spent_office).toBe(0);
    expect(cash.data.trust_held).toBe(0);
  });

  it('8. expense edits and creates reject nonsense values and foreign accounts', async () => {
    const a = await officeA(); const A = api(a.token);
    const e = await A('POST', '/api/expenses', { description: 'إيجار', amount: 2000, expense_date: TODAY });
    expect((await A('PATCH', `/api/expenses/${e.data.id}`, { amount: -500 })).status).toBe(400);
    expect((await A('PATCH', `/api/expenses/${e.data.id}`, { amount: 100, total_amount: 7777 })).status).toBe(200);
    const row = await env.DB.prepare('SELECT amount, total_amount FROM expenses WHERE id = ?').bind(e.data.id).first();
    expect(row.total_amount).toBe(100);
    expect((await A('POST', '/api/expenses', { description: 'x', amount: 100, tax_amount: -90, expense_date: TODAY })).status).toBe(400);
    const b = await officeB();
    const foreign = await env.DB.prepare(`SELECT id FROM accounts WHERE office_id = ? AND category = 'expense' LIMIT 1`).bind(b.office_id).first();
    if (foreign) expect((await A('PATCH', `/api/expenses/${e.data.id}`, { account_id: foreign.id })).status).toBe(400);
  });

  it('9. invoices: no negative totals, tax rounded to piasters', async () => {
    const a = await officeA(); const A = api(a.token);
    const { clientId } = await seedClientCase(A);
    expect((await A('POST', '/api/invoices', { client_id: clientId, issue_date: TODAY, discount: 500, lines: [{ description: 'x', amount: 100 }] })).status).toBe(400);
    expect((await A('POST', '/api/invoices', { client_id: clientId, issue_date: TODAY, lines: [{ description: 'x', quantity: -2, rate: 50 }] })).status).toBe(400);
    const i = await A('POST', '/api/invoices', { client_id: clientId, issue_date: TODAY, tax_rate: 14, discount: 0.01, lines: [{ description: 'x', amount: 999.99 }] });
    const inv = await env.DB.prepare('SELECT tax_amount, total FROM invoices WHERE id = ?').bind(i.data.id).first();
    expect(inv.tax_amount).toBe(140);
    expect(inv.total).toBe(1139.98);
    const k = await A('POST', '/api/invoices', { client_id: clientId, issue_date: TODAY, tax_rate: 14, lines: [{ description: 'x', amount: 10000 }] });
    expect((await env.DB.prepare('SELECT tax_amount FROM invoices WHERE id = ?').bind(k.data.id).first()).tax_amount).toBe(1400);
  });

  it('10. payroll is dated today for this month, never a future day', async () => {
    const a = await officeA(); const A = api(a.token); await plus(a.office_id);
    expect((await A('POST', '/api/lawyers', { name: 'محامي', salary: 8000 })).status).toBe(201);
    const r = await A('POST', '/api/expenses/payroll', { month: MONTH });
    expect(r.status).toBe(201);
    const e = await env.DB.prepare(`SELECT expense_date FROM expenses WHERE reference_number LIKE 'SAL-%'`).first();
    expect(e.expense_date <= TODAY).toBe(true);
    expect((await A('POST', '/api/expenses/payroll', { month: inDays(62).slice(0, 7) })).status).toBe(400);
  });
});

// ============================================================
// التحسينات: رد رصيد الموكل، إلغاء حركة الأمانة، سجل الحركات
// ============================================================
describe('finance improvements', () => {
  it('a client credit can be refunded up to the credit, and the statement and books follow', async () => {
    const a = await officeA(); const A = api(a.token);
    const { clientId } = await seedClientCase(A);
    expect((await A('POST', '/api/payments', { client_id: clientId, amount: 800, payment_date: TODAY })).status).toBe(201);
    expect((await A('POST', '/api/payments/refund', { client_id: clientId, amount: 900, date: TODAY })).status).toBe(400);
    const r = await A('POST', '/api/payments/refund', { client_id: clientId, amount: 500, date: TODAY });
    expect(r.status).toBe(201);
    expect(r.data.receipt_number).toMatch(/^RFD-/);
    // (شاشة كشف الحساب بتعمل import ديناميكي مبيشتغلش في بيئة الاختبار، فبنقيس نفس الرصيد من cash-summary)
    const { buildStatement } = await import('../worker/services/client-statement.js');
    const st = await buildStatement(env, a.office_id, clientId);
    expect(st.totals.balance).toBe(-300);
    expect(st.lines.some(l => l.kind === 'refund' && l.charge === 500)).toBe(true);
    const cash = await A('GET', `/api/fees/cash-summary?from=${MONTH}-01&to=${MONTH}-31`);
    expect(cash.data.credit_clients.find(c => c.client_id === clientId).balance).toBe(-300);
    expect(cash.data.collected).toBe(300);
    expect((await A('PATCH', `/api/payments/${r.data.id}`, { amount: 100 })).status).toBe(400);
    const tb = await A('GET', '/api/reports/trial-balance');
    expect(tb.data.is_balanced).toBe(true);
    // من غير رصيد: مفيش رد
    const other = await A('POST', '/api/clients', { name: 'تاني' });
    expect((await A('POST', '/api/payments/refund', { client_id: other.data.id, amount: 1, date: TODAY })).status).toBe(400);
    // مكتب تاني مايقدرش
    const b = await officeB();
    expect((await api(b.token)('POST', '/api/payments/refund', { client_id: clientId, amount: 1, date: TODAY })).status).toBe(400);
  });

  it('a trust transaction can be reversed once, and a deposit reversal cannot overdraw', async () => {
    const a = await officeA(); const A = api(a.token); await plus(a.office_id);
    const { clientId } = await seedClientCase(A);
    const d1 = await A('POST', '/api/fees/trust', { client_id: clientId, kind: 'deposit', amount: 1000, date: TODAY });
    const d2 = await A('POST', '/api/fees/trust', { client_id: clientId, kind: 'deposit', amount: 400, date: TODAY });
    expect((await A('POST', `/api/fees/trust/${d2.data.id}/reverse`, {})).status).toBe(201);
    expect((await A('POST', `/api/fees/trust/${d2.data.id}/reverse`, {})).status).toBe(400);
    let led = await A('GET', `/api/fees/trust/${clientId}`);
    expect(led.data.balance).toBe(1000);
    expect(led.data.rows.find(r => r.id === d2.data.id).reversed).toBe(true);
    expect((await A('POST', '/api/expenses', { description: 'رسوم', amount: 700, expense_date: TODAY, client_id: clientId, paid_from_trust: 1 })).status).toBe(201);
    expect((await A('POST', `/api/fees/trust/${d1.data.id}/reverse`, {})).status).toBe(400);
    const tb = await A('GET', '/api/reports/trial-balance');
    expect(tb.data.is_balanced).toBe(true);
  });

  it('the office owner can read the audit log, other roles and offices cannot see it', async () => {
    const a = await officeA(); const A = api(a.token);
    const { clientId } = await seedClientCase(A);
    const p = await A('POST', '/api/payments', { client_id: clientId, amount: 250, payment_date: TODAY });
    expect((await A('DELETE', `/api/payments/${p.data.id}`)).status).toBe(200);
    const log = await A('GET', '/api/audit-log?money=1');
    expect(log.status).toBe(200);
    const del = log.data.rows.find(r => r.entity === 'payment' && r.action === 'delete');
    expect(del.metadata.amount).toBe(250);
    expect(del.metadata.receipt_number).toBeTruthy();
    const b = await officeB();
    const lb = await api(b.token)('GET', '/api/audit-log');
    expect(lb.status).toBe(200);
    expect(lb.data.rows.some(r => r.entity_id === p.data.id && r.entity === 'payment')).toBe(false);
    // محامي في مكتب A
    const { hashPassword } = await import('../worker/lib/crypto.js');
    const { hash, salt } = await hashPassword('password123');
    await env.DB.prepare(`INSERT INTO users (office_id, email, password_hash, salt, role) VALUES (?,?,?,?,?)`).bind(a.office_id, 'l@a.com', hash, salt, 'lawyer').run();
    expect((await api(await login('l@a.com'))('GET', '/api/audit-log')).status).toBe(403);
  });
});

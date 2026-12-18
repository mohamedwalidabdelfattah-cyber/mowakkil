// tests/bank-transfer.test.js — التحويل البنكي الدولي (المكاتب السعودية):
// بيانات الحساب من الإعدادات بس، الطلب بالريال ومحتاج رقم العملية، والموافقة بتفعّل الباقة زي فودافون كاش بالظبط.
import { describe, it, expect, beforeEach } from 'vitest';
import { env, SELF } from './setup.js';
import { bankTransferInfo, superadminRoutes } from '../worker/routes/payment-requests.js';

let seq = 0;
async function makeOffice() {
  const id = 90000 + Math.floor(Math.random() * 1e6);
  const email = `bt${++seq}-${Date.now()}@t.com`;
  await env.DB.prepare(`INSERT INTO offices (id, name, status, trial_ends_at) VALUES (?,?,?,?)`)
    .bind(id, 'مكتب سعودي ' + seq, 'trial', new Date(Date.now() + 7 * 86400000).toISOString()).run();
  const { hashPassword } = await import('../worker/lib/crypto.js');
  const { hash, salt } = await hashPassword('password123');
  await env.DB.prepare(`INSERT INTO users (office_id, email, password_hash, salt, role, full_name) VALUES (?,?,?,?,'admin','أحمد')`)
    .bind(id, email, hash, salt).run();
  await env.DB.prepare(`INSERT INTO subscriptions (office_id, plan, status) VALUES (?, 'pro', 'trial')`).bind(id).run();
  const r = await SELF.fetch('https://x/api/auth/login', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password: 'password123' }),
  });
  return { id, token: (await r.json()).token };
}
const post = (token, body) => SELF.fetch('https://x/api/payment-requests', {
  method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token },
  body: JSON.stringify(body),
});

beforeEach(() => { env.JWT_SECRET = 'test-jwt-secret'; });

describe('bank transfer settings', () => {
  it('is off without IBAN or beneficiary, and cleans up the IBAN', () => {
    expect(bankTransferInfo({}).enabled).toBe(false);
    expect(bankTransferInfo({ BANK_TRANSFER_IBAN: 'EG12' }).enabled).toBe(false);
    expect(bankTransferInfo({ BANK_TRANSFER_NAME: 'x' }).enabled).toBe(false);
    expect(bankTransferInfo({ BANK_TRANSFER_NAME: ' A ', BANK_TRANSFER_IBAN: 'eg12 3456', BANK_TRANSFER_SWIFT: 'ab cd' }))
      .toMatchObject({ enabled: true, beneficiary: 'A', iban: 'EG123456', swift: 'ABCD', bank_name: null, currency: 'SAR' });
  });

  it('public info shows the account and SAR prices', async () => {
    const j = await (await SELF.fetch('https://x/api/payment-requests/info')).json();
    const d = j.data || j;
    expect(d.bank_transfer).toMatchObject({ enabled: true, beneficiary: 'Test Beneficiary', iban: 'EG000000000000000000000000000', swift: 'TESTEGCX' });
    expect(d.plans.starter.price_sar).toBe(149);
    expect(d.plans.lifetime_pro).toBeUndefined(); // مدى الحياة اتقفل للبيع الجديد
  });
});

describe('bank transfer request', () => {
  it('needs the transfer reference, not a phone', async () => {
    const o = await makeOffice();
    const r = await post(o.token, { plan: 'starter', method: 'bank_transfer', sender_name: 'خالد' });
    expect(r.status).toBe(400);
    expect((await r.json()).error).toMatch(/رقم العملية/);
  });

  it('is saved in SAR, and approving it activates the plan', async () => {
    const o = await makeOffice();
    const r = await post(o.token, { plan: 'pro', method: 'bank_transfer', sender_name: 'خالد', transfer_ref: 'FT123456' });
    expect(r.status).toBe(201);
    const d = await r.json();
    expect(d).toMatchObject({ status: 'pending', amount: 299, currency: 'SAR' });

    const row = await env.DB.prepare('SELECT * FROM payment_requests WHERE id = ?').bind(d.id).first();
    expect(row).toMatchObject({ amount_egp: 299, currency: 'SAR', method: 'bank_transfer', transfer_ref: 'FT123456', sender_phone: null });

    const mine = await (await SELF.fetch('https://x/api/payment-requests/my', { headers: { authorization: 'Bearer ' + o.token } })).json();
    expect((mine.data || mine)[0]).toMatchObject({ currency: 'SAR', method: 'bank_transfer' });

    const approve = superadminRoutes.find(x => x.method === 'POST' && String(x.path).includes('approve')).handler;
    const url = `https://x/api/superadmin/payment-requests/${d.id}/approve`;
    const res = await approve({
      env, params: [String(d.id)], superAdmin: { admin_id: 1, isOwner: true },
      request: new Request(url, { method: 'POST', body: '{}' }),
    });
    expect(res.status).toBe(200);
    const sub = await env.DB.prepare('SELECT plan, status, payment_method FROM subscriptions WHERE office_id = ?').bind(o.id).first();
    expect(sub).toMatchObject({ plan: 'pro', status: 'active', payment_method: 'bank_transfer' });
  });

  it('Egyptian methods still need the phone and stay in EGP', async () => {
    const o = await makeOffice();
    expect((await post(o.token, { plan: 'starter', method: 'instapay' })).status).toBe(400);
    const d = await (await post(o.token, { plan: 'starter', method: 'instapay', sender_phone: '01012345678' })).json();
    expect(d).toMatchObject({ amount: 199, currency: 'EGP' });
  });
});

describe('owner settings (super admin)', () => {
  const OWNER = { admin_id: 1, isOwner: true, role: 'owner' };
  const route = (m) => superadminRoutes.find(x => x.method === m && x.path === '/api/superadmin/payment-settings').handler;
  const put = (body) => route('PUT')({ env, superAdmin: OWNER, request: new Request('https://x', { method: 'PUT', body: JSON.stringify(body) }) });

  it('validates, saves, and the saved settings win over wrangler.toml', async () => {
    expect((await put({ bank_transfer: { enabled: true, beneficiary: 'X', iban: 'bad' } })).status).toBe(400);
    expect((await put({ bank_transfer: { enabled: true, beneficiary: '', iban: 'EG380019000500000000263180002' } })).status).toBe(400);
    expect((await put({ bank_transfer: { enabled: true, beneficiary: 'Y', iban: 'EG380019000500000000263180002', swift: 'abc' } })).status).toBe(400);

    let r = await put({ bank_transfer: { enabled: true, beneficiary: 'Owner Name', bank_name: 'Mashreq', iban: 'eg38 0019 0005 0000 0000 2631 8000 2', swift: 'mshqegca' } });
    expect(r.status).toBe(200);
    let info = (await (await SELF.fetch('https://x/api/payment-requests/info')).json()).data;
    expect(info.bank_transfer).toMatchObject({ enabled: true, beneficiary: 'Owner Name', iban: 'EG380019000500000000263180002', swift: 'MSHQEGCA' });

    const g = await (await route('GET')({ env, superAdmin: OWNER, request: new Request('https://x') })).json();
    expect(g.bank_transfer.iban).toBe('EG380019000500000000263180002');

    // قفله من اللوحة → المكتب السعودي ما يقدرش يبعت طلب تحويل
    r = await put({ bank_transfer: { enabled: false, beneficiary: 'Owner Name', iban: 'EG380019000500000000263180002' } });
    info = (await (await SELF.fetch('https://x/api/payment-requests/info')).json()).data;
    expect(info.bank_transfer.enabled).toBe(false);
    const o = await makeOffice();
    expect((await post(o.token, { plan: 'pro', method: 'bank_transfer', transfer_ref: 'FT1' })).status).toBe(400);

    await env.DB.prepare(`DELETE FROM platform_settings`).run();
  });

  it('is owner-only through the API', async () => {
    const { saPermFor } = await import('../worker/lib/sa-permissions.js');
    expect(saPermFor('PUT', '/api/superadmin/payment-settings')).toBe(saPermFor('PUT', '/api/superadmin/something-new'));
  });
});

describe('yearly subscription', () => {
  const approve = (id, body = '{}') => superadminRoutes.find(x => x.method === 'POST' && String(x.path).includes('approve')).handler({
    env, params: [String(id)], superAdmin: { admin_id: 1, isOwner: true },
    request: new Request(`https://x/api/superadmin/payment-requests/${id}/approve`, { method: 'POST', body }),
  });

  it('yearly always costs less than 12 months, in both currencies', async () => {
    const d = (await (await SELF.fetch('https://x/api/payment-requests/info')).json()).data;
    for (const p of Object.values(d.plans)) {
      expect(p.price_year).toBeLessThan(p.price * 12);
      expect(p.price_sar_year).toBeLessThan(p.price_sar * 12);
    }
  });

  it('a yearly request is charged the yearly price and activates for a year', async () => {
    const o = await makeOffice();
    const d = await (await post(o.token, { plan: 'pro', period: 'yearly', method: 'instapay', sender_phone: '01012345678' })).json();
    expect(d).toMatchObject({ amount: 3990, currency: 'EGP', period: 'yearly' });
    expect((await approve(d.id)).status).toBe(200);
    const sub = await env.DB.prepare('SELECT expires_at FROM subscriptions WHERE office_id = ?').bind(o.id).first();
    const days = (new Date(sub.expires_at) - Date.now()) / 86400000;
    expect(days).toBeGreaterThan(364);
    expect(days).toBeLessThan(366);
  });

  it('yearly in SAR by bank transfer', async () => {
    const o = await makeOffice();
    const d = await (await post(o.token, { plan: 'plus', period: 'yearly', method: 'bank_transfer', transfer_ref: 'FT9' })).json();
    expect(d).toMatchObject({ amount: 5990, currency: 'SAR' });
  });

  it('refuses a bad period and lifetime plans', async () => {
    const o = await makeOffice();
    expect((await post(o.token, { plan: 'pro', period: 'weekly', method: 'instapay', sender_phone: '01012345678' })).status).toBe(400);
    expect((await post(o.token, { plan: 'lifetime_pro', method: 'instapay', sender_phone: '01012345678' })).status).toBe(400);
  });
});

describe('cancel & billing period', () => {
  const del = (token) => SELF.fetch('https://x/api/payment-requests/my', { method: 'DELETE', headers: { authorization: 'Bearer ' + token } });

  it('the office can cancel its pending request, then send a new one', async () => {
    const o = await makeOffice();
    expect((await del(o.token)).status).toBe(404);
    const d = await (await post(o.token, { plan: 'pro', method: 'instapay', sender_phone: '01012345678' })).json();
    expect((await post(o.token, { plan: 'plus', method: 'instapay', sender_phone: '01012345678' })).status).toBe(409);
    expect((await del(o.token)).status).toBe(200);
    const row = await env.DB.prepare('SELECT status FROM payment_requests WHERE id = ?').bind(d.id).first();
    expect(row.status).toBe('cancelled');
    expect((await post(o.token, { plan: 'plus', method: 'instapay', sender_phone: '01012345678' })).status).toBe(201);
  });

  it('approving records monthly or yearly on the subscription', async () => {
    const { activatePlan } = await import('../worker/services/subscription-control.js');
    const o = await makeOffice();
    expect((await activatePlan(env, { officeId: o.id, plan: 'pro', days: 365, notify: false })).billing_period).toBe('yearly');
    expect((await activatePlan(env, { officeId: o.id, plan: 'pro', days: 30, notify: false })).billing_period).toBe('monthly');
    expect((await activatePlan(env, { officeId: o.id, plan: 'lifetime_pro', notify: false })).billing_period).toBe('lifetime');
    const s = await env.DB.prepare('SELECT billing_period FROM subscriptions WHERE office_id = ?').bind(o.id).first();
    expect(s.billing_period).toBe('lifetime');
  });
});

describe('MRR', () => {
  it('counts yearly as a twelfth of the yearly price and skips lifetime', async () => {
    const { protectedRoutes: routes } = await import("../worker/routes/superadmin.js");
    const stats = routes.find(r => r.path === '/api/superadmin/stats').handler;
    const before = await (await stats({ env, superAdmin: { admin_id: 1, isOwner: true } })).json();
    const { activatePlan } = await import('../worker/services/subscription-control.js');
    const o = await makeOffice();
    await activatePlan(env, { officeId: o.id, plan: 'pro', days: 365, notify: false });
    const after = await (await stats({ env, superAdmin: { admin_id: 1, isOwner: true } })).json();
    expect(after.mrr_egp - before.mrr_egp).toBe(333); // 3990 ÷ 12 (الجدول فاضي في الاختبار → الأسعار الاحتياطية)
    expect(after.by_period.yearly - (before.by_period.yearly || 0)).toBe(1);
  });
});

describe('admin insights / audit / users search', () => {
  it('routes are registered and owner-only ones are not open to staff', async () => {
    const { protectedRoutes: routes } = await import('../worker/routes/superadmin.js');
    const paths = routes.map(r => String(r.path));
    for (const p of ['/api/superadmin/insights', '/api/superadmin/audit', '/api/superadmin/users']) expect(paths).toContain(p);
    const { saPermFor } = await import('../worker/lib/sa-permissions.js');
    expect(saPermFor('GET', '/api/superadmin/audit')).toBe('owner');
    expect(saPermFor('GET', '/api/superadmin/insights')).toBe('sources.view');
    expect(saPermFor('GET', '/api/superadmin/users')).toBe('users.reset_password');
  });

  it('insights, audit and user search return data', async () => {
    const { protectedRoutes: routes } = await import('../worker/routes/superadmin.js');
    const o = await makeOffice();
    const sa = { admin_id: 1, role: 'owner', isOwner: true, perms: [] };
    const call = async (path, q = '') => {
      const route = routes.find(r => r.path === path);
      const res = await route.handler({ env, request: new Request('https://x' + path + q), url: new URL('https://x' + path + q), superAdmin: sa });
      return res.json();
    };
    await env.DB.prepare(`UPDATE subscriptions SET trial_ends_at = ? WHERE office_id = ?`).bind(new Date(Date.now() + 2 * 86400000).toISOString(), o.id).run();
    const ins = await call('/api/superadmin/insights');
    expect(Array.isArray(ins.signups)).toBe(true);
    expect(ins.new_30d).toBeGreaterThan(0);
    expect(ins.trials_ending.some(t => t.id === o.id)).toBe(true);

    const { audit } = await import('../worker/lib/audit.js');
    await audit(env, { office_id: o.id, action: 'plan_change', entity: 'subscription', entity_id: o.id, metadata: { from: 'pro', to: 'plus', by: 1 } });
    const log = await call('/api/superadmin/audit');
    expect(log.some(r => r.action === 'plan_change' && r.office_id === o.id && r.metadata.to === 'plus')).toBe(true);

    expect(await call('/api/superadmin/users', '?q=x')).toEqual([]);
    const found = await call('/api/superadmin/users', '?q=' + encodeURIComponent('bt'));
    expect(found.length).toBeGreaterThan(0);
    expect(found[0]).toHaveProperty('office_name');
  });
});

describe('team reassign', () => {
  it('moves clients and open tasks from one employee to another', async () => {
    const { routes } = await import('../worker/routes/sa-team.js');
    const route = routes.find(r => r.path instanceof RegExp && r.path.test('/api/superadmin/team/5/reassign'));
    const o = await makeOffice();
    const mk = async (email) => (await env.DB.prepare(`INSERT INTO super_admins (email, password_hash, salt, full_name) VALUES (?, 'x', 'y', ?)`).bind(email, email).run()).meta.last_row_id;
    const a = await mk(`a${Date.now()}@t.com`), b = await mk(`b${Date.now()}@t.com`);
    await env.DB.prepare(`INSERT INTO office_followup (office_id, stopped, assigned_to) VALUES (?, 0, ?)`).bind(o.id, a).run();
    await env.DB.prepare(`INSERT INTO sa_tasks (office_id, assigned_to, created_by, kind, due_at) VALUES (?,?,?,?,?)`).bind(o.id, a, a, 'call', '2026-12-20').run();
    const call = (from, to) => route.handler({
      env, params: [String(from)], superAdmin: { admin_id: 1, isOwner: true, perms: [] },
      request: new Request('https://x/api/superadmin/team/' + from + '/reassign', { method: 'POST', body: JSON.stringify({ to }) }),
    }).then(r => r.json());
    const r1 = await call(a, b);
    expect(r1.offices).toBe(1); expect(r1.tasks).toBe(1);
    expect((await env.DB.prepare('SELECT assigned_to FROM office_followup WHERE office_id = ?').bind(o.id).first()).assigned_to).toBe(b);
    expect((await env.DB.prepare('SELECT assigned_to FROM sa_tasks WHERE office_id = ?').bind(o.id).first()).assigned_to).toBe(b);
    const bad = await route.handler({ env, params: [String(b)], superAdmin: { admin_id: 1, isOwner: true, perms: [] }, request: new Request('https://x/', { method: 'POST', body: JSON.stringify({ to: b }) }) });
    expect(bad.status).toBe(400);
    const r2 = await call(b, null);
    expect(r2.tasks).toBe(1);
    expect((await env.DB.prepare('SELECT assigned_to FROM office_followup WHERE office_id = ?').bind(o.id).first()).assigned_to).toBe(null);
  });
});

describe('revenue report', () => {
  it('sums approved payments per month and currency, ignores pending', async () => {
    const { protectedRoutes: routes } = await import('../worker/routes/superadmin.js');
    const { saPermFor } = await import('../worker/lib/sa-permissions.js');
    expect(saPermFor('GET', '/api/superadmin/revenue')).toBe('payments.approve');
    const o = await makeOffice();
    const ins = (status, amount, cur) => env.DB.prepare(
      `INSERT INTO payment_requests (office_id, user_id, plan, amount_egp, currency, period, method, status, reviewed_at) VALUES (?,?,?,?,?,?,?,?,datetime('now'))`
    ).bind(o.id, 1, 'pro', amount, cur, 'yearly', 'bank_transfer', status).run();
    await ins('approved', 1000, 'SAR'); await ins('approved', 500, 'SAR'); await ins('pending', 9999, 'SAR');
    const route = routes.find(r => r.path === '/api/superadmin/revenue');
    const d = await (await route.handler({ env, request: new Request('https://x/api/superadmin/revenue'), url: new URL('https://x/api/superadmin/revenue?months=3'), superAdmin: { isOwner: true, perms: [] } })).json();
    const sar = d.by_month.filter(x => x.cur === 'SAR');
    expect(sar.reduce((t, x) => t + x.total, 0)).toBeGreaterThanOrEqual(1500);
    expect(d.by_month.reduce((t, x) => t + x.total, 0)).toBeLessThan(9999 + 1500 + 100000);
    expect(d.payments.every(p => p.amount !== 9999)).toBe(true);
    expect(d.by_method.some(m => m.method === 'bank_transfer')).toBe(true);
  });
});

describe('broadcast', () => {
  it('notifies matching offices only, previews without sending, owner-only', async () => {
    const { protectedRoutes: routes } = await import('../worker/routes/superadmin.js');
    const { saPermFor } = await import('../worker/lib/sa-permissions.js');
    expect(saPermFor('POST', '/api/superadmin/broadcast')).toBe('owner');
    const o = await makeOffice(); // trial
    const route = routes.find(r => r.path === '/api/superadmin/broadcast');
    const send = (body) => route.handler({
      env, superAdmin: { admin_id: 1, isOwner: true, perms: [] },
      request: new Request('https://x/api/superadmin/broadcast', { method: 'POST', body: JSON.stringify(body) }),
    });
    const prev = await (await send({ preview: true, audience: { sub_status: 'trial' } })).json();
    expect(prev.count).toBeGreaterThan(0);
    const before = (await env.DB.prepare('SELECT COUNT(*) c FROM notifications').first()).c;
    expect((await send({ title: 'x', audience: { sub_status: 'no-such' } })).status).toBe(400);
    expect((await send({ title: '', audience: {} })).status).toBe(400);
    expect((await send({ title: 'x', link: 'javascript:1', audience: { sub_status: 'trial' } })).status).toBe(400);
    expect((await env.DB.prepare('SELECT COUNT(*) c FROM notifications').first()).c).toBe(before);
    const r = await (await send({ title: 'تحديث جديد', body: 'جرّبوا الميزة', audience: { sub_status: 'trial' } })).json();
    expect(r.sent).toBe(prev.count);
    const n = await env.DB.prepare(`SELECT * FROM notifications WHERE office_id = ? AND title = 'تحديث جديد'`).bind(o.id).first();
    expect(n.type).toBe('system'); expect(n.user_id).toBe(null);
  });
});

describe('plan prices (single source: plan_features)', () => {
  const sa = { admin_id: 1, isOwner: true, perms: [] };
  const call = async (method, path, body) => {
    const { protectedRoutes: routes } = await import('../worker/routes/superadmin.js');
    const route = routes.find(r => r.method === method && (r.path instanceof RegExp ? r.path.test(path) : r.path === path));
    const m = route.path instanceof RegExp ? path.match(route.path) : [];
    const res = await route.handler({ env, params: m.slice(1), superAdmin: sa, request: new Request('https://x' + path, { method, body: body ? JSON.stringify(body) : undefined }), url: new URL('https://x' + path) });
    return { status: res.status, json: await res.json() };
  };

  it('is owner-only and validates input', async () => {
    const { saPermFor } = await import('../worker/lib/sa-permissions.js');
    expect(saPermFor('PUT', '/api/superadmin/plans/pro')).toBe('owner');
    expect(saPermFor('GET', '/api/superadmin/plans')).toBe('owner');
    const ok = { price_egp: 400, price_egp_year: 4000, price_sar: 300, price_sar_year: 3000 };
    expect((await call('PUT', '/api/superadmin/plans/free', ok)).status).toBe(400);
    expect((await call('PUT', '/api/superadmin/plans/lifetime_pro', ok)).status).toBe(400);
    expect((await call('PUT', '/api/superadmin/plans/pro', { ...ok, price_egp: -5 })).status).toBe(400);
    expect((await call('PUT', '/api/superadmin/plans/pro', { ...ok, price_egp: 'abc' })).status).toBe(400);
    expect((await call('PUT', '/api/superadmin/plans/pro', { ...ok, price_egp: 99.5 })).status).toBe(400);
    expect((await call('PUT', '/api/superadmin/plans/pro', { ...ok, price_egp_year: 300 })).status).toBe(400);    // أرخص من شهر
    expect((await call('PUT', '/api/superadmin/plans/pro', { ...ok, price_sar_year: 3601 })).status).toBe(400);   // أغلى من 12 شهر
  });

  it('a price change reaches the info endpoint and the amount charged, and is audited', async () => {
    await env.DB.prepare(
      `INSERT OR REPLACE INTO plan_features (plan, display_name, price_egp, features, limits, sort_order, price_sar, price_egp_year, price_sar_year) VALUES ('pro','الاحترافية',399,'{}','{}',2,299,3990,2990)`
    ).run();
    try {
      const r = await call('PUT', '/api/superadmin/plans/pro', { price_egp: 420, price_egp_year: 4200, price_sar: 333, price_sar_year: 3330 });
      expect(r.status).toBe(200);
      const d = await (await SELF.fetch('https://x/api/payment-requests/info')).json();
      const plans = (d.data || d).plans;
      expect(plans.pro).toMatchObject({ price: 420, price_year: 4200, price_sar: 333, price_sar_year: 3330 });
      expect(plans.starter.price).toBe(199); // مفيش صف: الاحتياطي
      const o = await makeOffice();
      const mine = await (await post(o.token, { plan: 'pro', method: 'instapay', sender_phone: '01012345678', period: 'yearly' })).json();
      const row = await env.DB.prepare('SELECT amount_egp FROM payment_requests WHERE office_id = ?').bind(o.id).first();
      expect(row.amount_egp).toBe(4200);
      const pub = await (await SELF.fetch('https://x/api/subscription/plans')).json();
      expect((pub.data || pub).find(p => p.plan === 'pro').price_egp).toBe(420); // نفس رقم صفحة الباقات
      const log = await env.DB.prepare(`SELECT metadata FROM audit_log WHERE action = 'plan_price_update' ORDER BY id DESC LIMIT 1`).first();
      expect(JSON.parse(log.metadata).from.price_egp).toBe(399);
      expect(mine).toBeTruthy();
    } finally {
      await env.DB.prepare(`DELETE FROM plan_features WHERE plan = 'pro'`).run();
    }
  });
});

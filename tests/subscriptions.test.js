// tests/subscriptions.test.js — التحكم في الاشتراكات:
// تفعيل باقة (من طلب دفع أو من الإدارة) بيشيل التجربة ويحسب المدة صح ويبعت للعميل إشعار،
// التذكيرات قبل النهاية بتتبعت مرة واحدة، والمكتب المقفول يقدر يوصل لصفحة التجديد بس.
import { describe, it, expect, beforeEach } from 'vitest';
import { env, SELF } from './setup.js';
import {
  activatePlan, extendTrial, setEndDate, suspendOffice, resumeOffice, runSubscriptionJobs, officeState,
} from '../worker/services/subscription-control.js';
import { superadminRoutes as prRoutes } from '../worker/routes/payment-requests.js';
import { routes as teamRoutes } from '../worker/routes/sa-team.js';
import { superadminRoutes as fuRoutes } from '../worker/routes/followup.js';

const OWNER = { isOwner: true, role: 'owner', admin_id: 1, perms: [] };
const call = async (routes, path, url = 'https://x' + path) => {
  const h = routes.find(r => r.method === 'GET' && r.path === path);
  const res = await h.handler({ env, url: new URL(url), superAdmin: OWNER, request: new Request(url) });
  return (await res.json());
};
const unwrap = (j) => j.data || j;

const DAY = 86400000;
const iso = (t) => new Date(t).toISOString();
let seq = 0;

async function makeOffice({ status = 'trial', trialDays = 14, plan = 'pro', subStatus = 'trial', expiresAt = null, reason = null } = {}) {
  const n = ++seq;
  const email = `sub${n}-${Date.now()}@t.com`;
  const trialEnds = trialDays === null ? null : iso(Date.now() + trialDays * DAY);
  // أرقام عالية: ملفات الاختبار التانية بتستخدم 1، 2، … وكاش حالة المكتب (20 ثانية) مشترك في نفس الـ isolate
  const id = 50000 + Math.floor(Math.random() * 1e6);
  await env.DB.prepare(`INSERT INTO offices (id, name, status, trial_ends_at, suspended_reason) VALUES (?,?,?,?,?)`)
    .bind(id, 'مكتب ' + n, status, trialEnds, reason).run();
  const { hashPassword } = await import('../worker/lib/crypto.js');
  const { hash, salt } = await hashPassword('password123');
  const u = await env.DB.prepare(`INSERT INTO users (office_id, email, password_hash, salt, role, full_name) VALUES (?,?,?,?,'admin','أحمد')`).bind(id, email, hash, salt).run();
  await env.DB.prepare(`INSERT INTO subscriptions (office_id, plan, status, trial_ends_at, expires_at) VALUES (?,?,?,?,?)`)
    .bind(id, plan, subStatus, trialEnds, expiresAt).run();
  return { id, email, userId: u.meta.last_row_id };
}
async function login(email) {
  const r = await SELF.fetch('https://x/api/auth/login', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password: 'password123' }),
  });
  return (await r.json()).token;
}
const get = (token, path) => SELF.fetch('https://x' + path, { headers: { authorization: 'Bearer ' + token } });
const row = (id) => env.DB.prepare(
  `SELECT o.status, o.trial_ends_at, o.suspended_reason, s.plan, s.status AS sub_status, s.expires_at, s.trial_ends_at AS sub_trial
   FROM offices o JOIN subscriptions s ON s.office_id = o.id WHERE o.id = ?`).bind(id).first();
const notes = async (id, type) => (await env.DB.prepare(
  `SELECT title, body FROM notifications WHERE office_id = ? ${type ? 'AND type = ?' : ''} ORDER BY id`).bind(...(type ? [id, type] : [id])).all()).results;

beforeEach(() => {
  env.SETUP_KEY = 'k'; env.JWT_SECRET = 'test-jwt-secret';
  delete env.ENFORCE_PAID_EXPIRY;
});

describe('subscription control', () => {
  it('approving a payment request activates the plan, clears the trial, and tells the customer', async () => {
    const o = await makeOffice({ trialDays: 10 });
    const pr = await env.DB.prepare(
      `INSERT INTO payment_requests (office_id, user_id, plan, amount_egp, method, sender_phone) VALUES (?, ?, 'starter', 199, 'vodafone_cash', '0100')`
    ).bind(o.id, o.userId).run();
    const approve = prRoutes.find(r => String(r.path).includes('approve'));
    const req = new Request('https://x/', { method: 'POST', body: '{}' });
    const res = await approve.handler({ request: req, env, params: [String(pr.meta.last_row_id)], superAdmin: { admin_id: 1 } });
    expect(res.status).toBe(200);
    const r = await row(o.id);
    expect(r.status).toBe('active');
    expect(r.plan).toBe('starter');
    expect(r.sub_status).toBe('active');
    expect(r.trial_ends_at).toBe(null);           // التاريخ القديم ما يفضلش ظاهر
    expect(r.sub_trial).toBe(null);
    expect(Math.round((new Date(r.expires_at) - Date.now()) / DAY)).toBe(30);
    const n = await notes(o.id, 'subscription_update');
    expect(n.length).toBe(1);
    expect(n[0].title).toContain('الأساسية');
    // نفس الطلب ما يتقبلش مرتين
    const again = await approve.handler({ request: new Request('https://x/', { method: 'POST', body: '{}' }), env, params: [String(pr.meta.last_row_id)], superAdmin: { admin_id: 1 } });
    expect(again.status).toBe(404);
  });

  it('rejecting a payment request notifies the customer with the reason', async () => {
    const o = await makeOffice();
    const pr = await env.DB.prepare(
      `INSERT INTO payment_requests (office_id, user_id, plan, amount_egp, method, sender_phone) VALUES (?, ?, 'pro', 399, 'instapay', '0100')`
    ).bind(o.id, o.userId).run();
    const reject = prRoutes.find(r => String(r.path).includes('reject'));
    const res = await reject.handler({ request: new Request('https://x/', { method: 'POST', body: JSON.stringify({ reason: 'التحويل ما وصلش' }) }), env, params: [String(pr.meta.last_row_id)], superAdmin: { admin_id: 1 } });
    expect(res.status).toBe(200);
    const n = await notes(o.id, 'subscription_update');
    expect(n[0].body).toContain('التحويل ما وصلش');
  });

  it('renewing an active paid plan adds the days after the current end (no lost days)', async () => {
    const end = Date.now() + 5 * DAY;
    const o = await makeOffice({ status: 'active', plan: 'starter', subStatus: 'active', expiresAt: iso(end), trialDays: null });
    const res = await activatePlan(env, { officeId: o.id, plan: 'starter', days: 30, notify: false });
    expect(Math.round((new Date(res.expires_at) - end) / DAY)).toBe(30);
  });

  it('lifetime plans have no end date, and setting an end date on them is refused', async () => {
    const o = await makeOffice();
    const res = await activatePlan(env, { officeId: o.id, plan: 'lifetime_pro', notify: false });
    expect(res.expires_at).toBe(null);
    expect(officeState({ ...(await row(o.id)), office_status: 'active' }).key).toBe('lifetime');
    await expect(setEndDate(env, { officeId: o.id, date: iso(Date.now() + 9 * DAY), notify: false })).rejects.toThrow();
  });

  it('extending an expired trial unlocks the office and counts from today', async () => {
    const o = await makeOffice({ status: 'suspended', trialDays: -4, reason: 'انتهت التجربة المجانية' });
    const res = await extendTrial(env, { officeId: o.id, days: 7, notify: false });
    expect(Math.round((new Date(res.trial_ends_at) - Date.now()) / DAY)).toBe(7);
    const r = await row(o.id);
    expect(r.status).toBe('trial');
    expect(r.suspended_reason).toBe(null);
  });

  it('suspend / resume: resume puts a paid office back to active and refuses when nothing is left', async () => {
    const o = await makeOffice({ status: 'active', plan: 'pro', subStatus: 'active', expiresAt: iso(Date.now() + 20 * DAY), trialDays: null });
    await suspendOffice(env, { officeId: o.id, reason: 'اختبار' });
    expect((await row(o.id)).status).toBe('suspended');
    expect((await resumeOffice(env, { officeId: o.id })).status).toBe('active');
    const dead = await makeOffice({ status: 'suspended', trialDays: -3, reason: 'انتهت التجربة المجانية' });
    await expect(resumeOffice(env, { officeId: dead.id })).rejects.toThrow();
  });

  it('expired trial: the API answers 402 TRIAL_EXPIRED, but the renewal pages still work', async () => {
    const o = await makeOffice({ trialDays: -1 });
    const token = await login(o.email);
    const blocked = await get(token, '/api/cases');
    expect(blocked.status).toBe(402);
    expect((await blocked.json()).code).toBe('TRIAL_EXPIRED');
    expect((await get(token, '/api/subscription/me')).status).toBe(200);
    expect((await get(token, '/api/payment-requests/my')).status).toBe(200);
  });

  it('daily job: reminds once per stage, and locks a lapsed paid plan only when enforcement is on', async () => {
    const ending = await makeOffice({ trialDays: 2 });
    const lapsed = await makeOffice({ status: 'active', plan: 'starter', subStatus: 'active', expiresAt: iso(Date.now() - 5 * DAY), trialDays: null });

    await runSubscriptionJobs(env);
    await runSubscriptionJobs(env);
    const n = await notes(ending.id, 'subscription_reminder');
    expect(n.length).toBe(1);
    expect(n[0].title).toContain('3 أيام');
    expect((await row(lapsed.id)).status).toBe('active'); // من غير ENFORCE_PAID_EXPIRY ما يتقفلش

    env.ENFORCE_PAID_EXPIRY = '1';
    // اتبعتله تنبيه «جدّد خلال 3 أيام» النهارده → لسه ما يتقفلش
    expect((await notes(lapsed.id, 'subscription_reminder'))[0].title).toContain('خلال 3 أيام');
    await runSubscriptionJobs(env);
    expect((await row(lapsed.id)).status).toBe('active');
    // بعد 3 أيام من التنبيه ومجدّدش → يتقفل ويوصله إشعار
    await env.DB.prepare('UPDATE offices SET last_expired_notice_at = ? WHERE id = ?').bind(iso(Date.now() - 3 * DAY), lapsed.id).run();
    await runSubscriptionJobs(env);
    const r = await row(lapsed.id);
    expect((await notes(lapsed.id, 'subscription_update')).at(-1).title).toContain('اتقفل');
    expect(r.status).toBe('suspended');
    expect(r.suspended_reason).toBe('انتهى الاشتراك');
    const token = await login(lapsed.email);
    const blocked = await get(token, '/api/cases');
    expect(blocked.status).toBe(402);
    expect((await blocked.json()).code).toBe('SUBSCRIPTION_EXPIRED');
  });

  it('the CRM and follow-up tabs use the same status as the subscriptions tab', async () => {
    // مكتب لسه في التجربة بس بيانات قديمة كاتبة له اشتراك «نشط» → لازم يظهر تجربة مش مشترك
    const legacy = await makeOffice({ trialDays: 8, plan: 'plus', subStatus: 'active' });
    const renew = await makeOffice({ status: 'active', plan: 'starter', subStatus: 'active', expiresAt: iso(Date.now() + 4 * DAY), trialDays: null });
    const lapsed = await makeOffice({ status: 'active', plan: 'pro', subStatus: 'active', expiresAt: iso(Date.now() - 2 * DAY), trialDays: null });

    const crm = unwrap(await call(teamRoutes, '/api/superadmin/crm'));
    const by = Object.fromEntries(crm.rows.map(r => [r.id, r]));
    expect(by[legacy.id].status).not.toBe('subscribed');
    expect(by[legacy.id].sub_state).toBe('trial');
    expect(by[renew.id].status).toBe('renew_soon');
    expect(by[renew.id].sub_state).toBe('paid_ending');
    expect(by[lapsed.id].status).toBe('lapsed');

    const fu = unwrap(await call(fuRoutes, '/api/superadmin/followups'));
    const fb = Object.fromEntries(fu.items.map(i => [i.office_id, i]));
    expect(fb[legacy.id]).toBeTruthy();                  // كان بيختفي من المتابعة
    expect(fb[renew.id].segment).toBe('renew_soon');
    expect(fb[renew.id].due_key).toBe('renew_soon');      // رسالة التجديد مش رسالة الترحيب
    expect(fb[lapsed.id].due_key).toBe('renew_lapsed');
  });
});

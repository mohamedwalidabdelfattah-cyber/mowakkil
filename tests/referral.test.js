// «ادعُ واكسب»: مقفول افتراضياً، والمكافأة بعد أول دفع بس، مرة واحدة، وبحد سنوي.
import { SELF, env } from 'cloudflare:test';
import { describe, it, expect, beforeEach } from 'vitest';
import { sanitizeReferral, rewardReferral } from '../worker/lib/referral.js';
import { activatePlan } from '../worker/services/subscription-control.js';

const SETUP_KEY = 'test-setup-key';
const call = (method, path, body, token, headers = {}) => SELF.fetch('https://x' + path, {
  method, headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined,
});
const j = r => r.json();
let n = 0;
const signup = (extra = {}, ip = null) => (++n, call('POST', '/api/signup', {
  office_name: 'مكتب ' + n, full_name: 'محامي ' + n, phone: '011' + String(20000000 + n * 7919), password: 'password123', country: 'EG', ...extra,
}, null, { 'cf-connecting-ip': ip || '10.0.0.' + n }));
const daysLeft = iso => Math.round((Date.parse(iso) - Date.now()) / 86400000);

describe('ادعُ واكسب', () => {
  beforeEach(() => { env.SETUP_KEY = SETUP_KEY; env.JWT_SECRET = 'test-jwt-secret'; });

  it('الإعدادات بتتنضف، والافتراضي مقفول', () => {
    expect(sanitizeReferral(null).enabled).toBe(false);
    expect(sanitizeReferral({ enabled: true, inviter_days: 9999, invitee_trial_days: 3, trigger: 'x' })).toMatchObject({ enabled: true, inviter_days: 30, invitee_trial_days: 30, trigger: 'paid' });
  });

  it('مقفول: التسجيل بكود زي العادي بالظبط، وشاشة المكتب بتقول مقفول', async () => {
    const a = await j(await signup());
    expect((await j(await call('GET', '/api/referral', null, a.token))).enabled).toBe(false);
    const b = await j(await signup({ ref: 'ANYCODE1' }));
    expect(daysLeft(b.trial_ends_at)).toBe(15);
    expect((await env.DB.prepare('SELECT COUNT(*) AS c FROM referrals').first()).c).toBe(0);
  });

  it('شغال: تجربة 30 يوم للجديد، والمكافأة بعد أول دفع بس ومرة واحدة، وحد سنوي', async () => {
    await env.DB.prepare(`INSERT OR REPLACE INTO platform_settings (key, value) VALUES ('referral', ?)`)
      .bind(JSON.stringify({ enabled: true, inviter_days: 30, invitee_trial_days: 30, trigger: 'paid', yearly_cap_days: 45 })).run();
    const a = await j(await signup({}, '10.9.9.1'));
    const me = await j(await call('GET', '/api/referral', null, a.token));
    expect(me.code).toMatch(/^[A-Z2-9]{7}$/);
    expect(me.link).toContain('/signup?ref=' + me.code);
    expect((await j(await call('GET', '/api/referral', null, a.token))).code).toBe(me.code); // ثابت

    const b = await j(await signup({ ref: me.code.toLowerCase() }));
    expect(daysLeft(b.trial_ends_at)).toBe(30);
    let r = await env.DB.prepare('SELECT * FROM referrals WHERE invitee_office_id = ?').bind(b.office_id).first();
    expect([r.referrer_office_id, r.status, r.invitee_bonus_days]).toEqual([a.office_id, 'signed', 15]);

    const trialBefore = (await env.DB.prepare('SELECT trial_ends_at FROM offices WHERE id = ?').bind(a.office_id).first()).trial_ends_at;
    // تفعيل من غير دفع (مثلاً هدية من الإدارة) = مفيش مكافأة
    await activatePlan(env, { officeId: b.office_id, plan: 'pro', days: 30, notify: false });
    expect((await env.DB.prepare('SELECT status FROM referrals WHERE id = ?').bind(r.id).first()).status).toBe('signed');
    // أول دفع حقيقي = 30 يوم لصاحب الدعوة
    await activatePlan(env, { officeId: b.office_id, plan: 'pro', days: 30, notify: false, payment: { amount: 500, method: 'test' } });
    r = await env.DB.prepare('SELECT * FROM referrals WHERE id = ?').bind(r.id).first();
    expect([r.status, r.reward_days]).toEqual(['rewarded', 30]);
    const trialAfter = (await env.DB.prepare('SELECT trial_ends_at FROM offices WHERE id = ?').bind(a.office_id).first()).trial_ends_at;
    expect(Math.round((Date.parse(trialAfter) - Date.parse(trialBefore)) / 86400000)).toBe(30);
    // دفع تاني لنفس المكتب = مفيش مكافأة تانية
    await activatePlan(env, { officeId: b.office_id, plan: 'pro', days: 30, notify: false, payment: { amount: 500, method: 'test' } });
    expect(await rewardReferral(env, b.office_id)).toBe(null);
    const t3 = (await env.DB.prepare('SELECT trial_ends_at FROM offices WHERE id = ?').bind(a.office_id).first()).trial_ends_at;
    expect(t3).toBe(trialAfter);

    // مكتب تاني من الدعوة: الحد السنوي 45 → 15 يوم بس، والتالت ما ياخدش حاجة
    const c = await j(await signup({ ref: me.code }));
    await activatePlan(env, { officeId: c.office_id, plan: 'pro', days: 30, notify: false, payment: { amount: 500, method: 'test' } });
    expect((await env.DB.prepare('SELECT reward_days FROM referrals WHERE invitee_office_id = ?').bind(c.office_id).first()).reward_days).toBe(15);
    const d = await j(await signup({ ref: me.code }));
    await activatePlan(env, { officeId: d.office_id, plan: 'pro', days: 30, notify: false, payment: { amount: 500, method: 'test' } });
    expect((await env.DB.prepare('SELECT status FROM referrals WHERE invitee_office_id = ?').bind(d.office_id).first()).status).toBe('capped');

    const view = await j(await call('GET', '/api/referral', null, a.token));
    expect(view.stats).toEqual({ invited: 3, paid: 3, days_earned: 45 });
    // المكتب الجديد مايشوفش دعوات غيره
    expect((await j(await call('GET', '/api/referral', null, b.token))).rows.length).toBe(0);
  }, 60000);

  it('التسجيل من نفس شبكة صاحب الدعوة = تحت المراجعة، ومفيش مكافأة لوحدها', async () => {
    await env.DB.prepare(`INSERT OR REPLACE INTO platform_settings (key, value) VALUES ('referral', ?)`)
      .bind(JSON.stringify({ enabled: true })).run();
    const a = await j(await signup({}, '10.7.7.7'));
    const code = (await j(await call('GET', '/api/referral', null, a.token))).code;
    const b = await j(await signup({ ref: code }, '10.7.7.7'));
    const r = await env.DB.prepare('SELECT status FROM referrals WHERE invitee_office_id = ?').bind(b.office_id).first();
    expect(r.status).toBe('review');
    await activatePlan(env, { officeId: b.office_id, plan: 'pro', days: 30, notify: false, payment: { amount: 500, method: 'test' } });
    const r2 = await env.DB.prepare('SELECT status, paid_at FROM referrals WHERE invitee_office_id = ?').bind(b.office_id).first();
    expect(r2.status).toBe('review');
    expect(r2.paid_at).toBeTruthy();
  }, 60000);

  it('لوحة الإدارة: المالك بيفعّل البرنامج، ويوافق على دعوة تحت المراجعة بعد ما المكتب دفع', async () => {
    await SELF.fetch('https://x/api/superadmin/setup', { method: 'POST', headers: { 'content-type': 'application/json', 'x-setup-key': SETUP_KEY }, body: JSON.stringify({ email: 'owner@sa.test', password: 'sa-pass-12345', full_name: 'المالك' }) });
    const T = (await j(await call('POST', '/api/superadmin/login', { email: 'owner@sa.test', password: 'sa-pass-12345' }))).token;
    expect((await j(await call('GET', '/api/superadmin/referrals', null, T))).settings.enabled).toBe(false);
    const saved = await j(await call('PUT', '/api/superadmin/referrals/settings', { enabled: true, inviter_days: 20 }, T));
    expect([saved.enabled, saved.inviter_days]).toEqual([true, 20]);
    const a = await j(await signup({}, '10.5.5.5'));
    const code = (await j(await call('GET', '/api/referral', null, a.token))).code;
    const b = await j(await signup({ ref: code }, '10.5.5.5'));
    await activatePlan(env, { officeId: b.office_id, plan: 'pro', days: 30, notify: false, payment: { amount: 500, method: 'test' } });
    const list = await j(await call('GET', '/api/superadmin/referrals', null, T));
    expect(list.rows[0]).toMatchObject({ status: 'review', invitee_office_id: b.office_id });
    expect((await call('POST', `/api/superadmin/referrals/${list.rows[0].id}/decide`, { action: 'approve' }, T)).status).toBe(200);
    const r = await env.DB.prepare('SELECT status, reward_days FROM referrals WHERE id = ?').bind(list.rows[0].id).first();
    expect(r).toEqual({ status: 'rewarded', reward_days: 20 });
    // من غير توكن لوحة الإدارة: ممنوع
    expect((await call('PUT', '/api/superadmin/referrals/settings', { enabled: false }, a.token)).status).toBeGreaterThanOrEqual(401);
  }, 60000);
});

// tests/sa-notify.test.js — إعدادات تنبيهات التجديد وإشعارات الفريق
import { describe, it, expect } from 'vitest';
import { env } from './setup.js';
import { routes } from '../worker/routes/sa-notify.js';
import { sanitizeNotify, loadNotifySettings } from '../worker/lib/renewal-settings.js';
import { saPermFor, saCan } from '../worker/lib/sa-permissions.js';
import { runRenewalTasks } from '../worker/services/renewal-followups.js';
import { pushTeamDigest } from '../worker/services/team-push.js';
import { runSubscriptionJobs } from '../worker/services/subscription-control.js';

const call = async (sa, method, path, body) => {
  const route = routes.find(r => r.method === method && r.path === path);
  const res = await route.handler({ env, params: [], superAdmin: sa, url: new URL('https://x' + path), request: new Request('https://x' + path, { method, body: body ? JSON.stringify(body) : undefined }) });
  return { status: res.status, json: await res.json() };
};
const owner = { admin_id: 1, isOwner: true, perms: [] };
const DAY = 86400000;
const fmt = (t) => new Date(t).toISOString().slice(0, 19).replace('T', ' ');

describe('notify settings', () => {
  it('sanitize: defaults, day-0 fixed, bad input ignored', () => {
    const d = sanitizeNotify(null);
    expect(d.customer).toEqual({ enabled: true, paid_days: [7, 3, 1], trial_days: [3, 1] });
    expect(d.team.push_hour).toBe(9);
    const s = sanitizeNotify({ customer: { paid_days: [3, 99, '1'], trial_days: 'x' }, team: { push_hour: 3, steps: { p3: false, zz: false } }, owner_summary: 'no' });
    expect(s.customer.paid_days).toEqual([3, 1]);
    expect(s.customer.trial_days).toEqual([3, 1]);
    expect(s.team.push_hour).toBe(9);
    expect(s.team.steps.p3).toBe(false); expect(s.team.steps.zz).toBeUndefined();
    expect(s.owner_summary).toBe(true);
  });

  it('permissions: settings owner-only, device endpoints for any member', () => {
    const staff = { isOwner: false, perms: ['work.assign'] };
    expect(saCan(staff, saPermFor('GET', '/api/superadmin/notify/settings'))).toBe(false);
    expect(saCan(staff, saPermFor('PUT', '/api/superadmin/notify/settings'))).toBe(false);
    expect(saCan(staff, saPermFor('POST', '/api/superadmin/notify/push/subscribe'))).toBe(true);
    expect(saCan(staff, saPermFor('GET', '/api/superadmin/notify/push'))).toBe(true);
  });

  it('save and load; team switch off stops task generation; push validation', async () => {
    const put = await call(owner, 'PUT', '/api/superadmin/notify/settings', { settings: { team: { enabled: false, push: false }, customer: { paid_days: [3] } } });
    expect(put.status).toBe(200);
    const s = await loadNotifySettings(env);
    expect(s.team.enabled).toBe(false); expect(s.customer.paid_days).toEqual([3]);
    const got = (await call(owner, 'GET', '/api/superadmin/notify/settings')).json;
    expect(got.steps.length).toBe(13); expect(got.settings.team.push).toBe(false);
    expect((await runRenewalTasks(env)).disabled).toBe(true);
    expect((await pushTeamDigest(env)).sent).toBe(0);
    expect((await call(owner, 'POST', '/api/superadmin/notify/push/subscribe', { endpoint: 'http://bad', keys: {} })).status).toBe(400);
    expect((await call(owner, 'POST', '/api/superadmin/notify/push/test')).status).toBe(400); // مفيش جهاز مفعّل
  });

  it('customer reminder days follow settings (day 1 disabled → no reminder; day 0 always)', async () => {
    const mk = async (id, days) => {
      await env.DB.prepare(`INSERT INTO offices (id, name, status) VALUES (?, ?, 'active')`).bind(id, 'م' + id).run();
      await env.DB.prepare(`INSERT INTO subscriptions (office_id, plan, status, expires_at) VALUES (?, 'starter', 'active', ?)`).bind(id, fmt(Date.now() + days * DAY)).run();
    };
    await mk(771, 0.5);       // بكرة
    await mk(772, -0.2);      // خلص
    await call(owner, 'PUT', '/api/superadmin/notify/settings', { settings: { customer: { paid_days: [7, 3] } } });
    await runSubscriptionJobs(env);
    const w = async (id) => (await env.DB.prepare('SELECT last_trial_warning_at AS k FROM offices WHERE id = ?').bind(id).first()).k;
    expect(await w(771)).toBeNull();             // يوم 1 مقفول
    expect(await w(772)).toMatch(/^paid:0:/);     // يوم الانتهاء ثابت
    await call(owner, 'PUT', '/api/superadmin/notify/settings', { settings: { customer: { enabled: false } } });
    await env.DB.prepare('UPDATE offices SET last_trial_warning_at = NULL WHERE id = 772').run();
    await runSubscriptionJobs(env);
    expect(await w(772)).toMatch(/^paid:0:/);     // اتسجّل من غير إرسال (عشان القفل التلقائي يفضل شغال)
    const n = await env.DB.prepare(`SELECT COUNT(*) AS c FROM notifications WHERE office_id = 772 AND type = 'subscription_reminder'`).first();
    expect(n.c).toBeLessThanOrEqual(1);          // الأولى بس (قبل ما نقفل التنبيهات)
  });

  it('owner edits the automatic trial message; it is what gets sent; saving without texts keeps it', async () => {
    await call(owner, 'PUT', '/api/superadmin/notify/settings', { settings: { customer: { messages: { t3: { title: '', body: 'يا {المكتب} تجربتك لحد {التاريخ}' } } } } });
    await call(owner, 'PUT', '/api/superadmin/notify/settings', { settings: { team: { enabled: false } } });
    await env.DB.prepare(`INSERT INTO offices (id, name, status, trial_ends_at) VALUES (881, 'مكتب الأمل', 'trial', ?)`).bind(fmt(Date.now() + 2.5 * DAY)).run();
    await runSubscriptionJobs(env);
    const n = await env.DB.prepare(`SELECT title, body FROM notifications WHERE office_id = 881 AND type = 'subscription_reminder'`).first();
    expect(n.title).toBe('⏳ فاضل 3 أيام على نهاية التجربة');
    expect(n.body).toMatch(/^يا مكتب الأمل تجربتك لحد .+2/);
    const got = (await call(owner, 'GET', '/api/superadmin/notify/settings')).json;
    expect(got.sent[0].office_name).toBe('مكتب الأمل');
    expect(got.messages.t0.when).toContain('يوم ما تخلص');
  });
});

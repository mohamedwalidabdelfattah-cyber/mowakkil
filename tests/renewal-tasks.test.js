// tests/renewal-tasks.test.js — مهام التجديد التلقائية للفريق
import { describe, it, expect } from 'vitest';
import { env } from './setup.js';
import { runRenewalTasks, pickStep } from '../worker/services/renewal-followups.js';

const DAY = 86400000;
let n = 0;
async function mkOffice({ plan = 'starter', days, status = 'active', trial = false }) {
  const end = new Date(Date.now() + days * DAY).toISOString().slice(0, 19).replace('T', ' ');
  const id = 880000 + Math.floor(Math.random() * 90000) + ++n;
  await env.DB.prepare(`INSERT INTO offices (id, name, status, trial_ends_at) VALUES (?, ?, ?, ?)`).bind(id, 'مكتب ' + n, trial ? 'trial' : status, trial ? end : null).run();
  await env.DB.prepare(`INSERT INTO subscriptions (office_id, plan, status, expires_at) VALUES (?, ?, ?, ?)`).bind(id, trial ? 'free' : plan, trial ? 'trial' : 'active', trial ? null : end).run();
  return id;
}
const mkStaff = async (name) => (await env.DB.prepare(`INSERT INTO super_admins (email, password_hash, salt, full_name, role) VALUES (?, 'x', 'y', ?, 'staff')`).bind(`rn${Date.now()}${++n}@t.com`, name).run()).meta.last_row_id;
const tasks = (id, st = 'open') => env.DB.prepare(`SELECT * FROM sa_tasks WHERE office_id = ? AND status = ? ORDER BY id`).bind(id, st).all().then(r => r.results);

describe('renewal tasks', () => {
  it('pickStep: latest reached step, not backfilled when stale', () => {
    expect(pickStep('paid', 10)).toBeNull();
    expect(pickStep('paid', 3).id).toBe('p3');
    expect(pickStep('paid', 2).id).toBe('p3');
    expect(pickStep('paid', 1).id).toBe('p1');
    expect(pickStep('paid', 0).id).toBe('p0');
    expect(pickStep('paid', -3).id).toBe('pm3');
    expect(pickStep('paid', -20)).toBeNull();        // فاتت من زمان
    expect(pickStep('paid', -30).id).toBe('pm30');
    expect(pickStep('paid', -90)).toBeNull();
    expect(pickStep('trial', 3).id).toBe('t3');
  });

  it('creates one task 3 days before, once only, assigned to least-loaded staff', async () => {
    await mkStaff('موظف');
    const id = await mkOffice({ days: 2.5 });        // ceil = 3
    const r1 = await runRenewalTasks(env);
    expect(r1.created).toBeGreaterThanOrEqual(1);
    const t = await tasks(id);
    expect(t.length).toBe(1);
    expect(t[0].kind).toBe('whatsapp'); expect(t[0].note.startsWith('🔔')).toBe(true);
    await runRenewalTasks(env);
    expect((await tasks(id)).length).toBe(1);          // من غير تكرار
  });

  it('next stage supersedes the older open one; renewal closes auto tasks; manual tasks stay', async () => {
    await mkStaff('موظف');
    const id = await mkOffice({ days: 2.5 });
    await runRenewalTasks(env);
    await env.DB.prepare(`INSERT INTO sa_tasks (office_id, assigned_to, kind, note, due_at) VALUES (?, 1, 'call', 'مهمة يدوية', '2026-12-30')`).bind(id).run();
    await env.DB.prepare(`UPDATE subscriptions SET expires_at = ? WHERE office_id = ?`).bind(new Date(Date.now() + 0.5 * DAY).toISOString().slice(0, 19).replace('T', ' '), id).run();
    await runRenewalTasks(env, { now: Date.now() });
    const open = await tasks(id);
    expect(open.some(x => x.note.includes('بكرة'))).toBe(true);   // p1
    expect(open.some(x => x.note.includes('بعد 3 أيام'))).toBe(false);
    expect((await tasks(id, 'cancelled')).length).toBe(1);
    // العميل جدّد
    await env.DB.prepare(`UPDATE subscriptions SET expires_at = ? WHERE office_id = ?`).bind(new Date(Date.now() + 40 * DAY).toISOString().slice(0, 19).replace('T', ' '), id).run();
    await runRenewalTasks(env);
    const left = await tasks(id);
    expect(left.length).toBe(1); expect(left[0].note).toBe('مهمة يدوية');
  });

  it('post-expiry follow-up, stops on not_interested, lifetime ignored, old expiries not flooded', async () => {
    await mkStaff('موظف');
    const lapsed = await mkOffice({ days: -3.2 });   // خلص من 3 أيام
    const dead = await mkOffice({ days: -50 });      // قديم جداً
    const life = await mkOffice({ plan: 'lifetime_pro', days: 1 });
    const stopped = await mkOffice({ days: -3.2 });
    await env.DB.prepare(`INSERT INTO sa_contacts (office_id, agent_id, outcome) VALUES (?, 1, 'not_interested')`).bind(stopped).run();
    await runRenewalTasks(env);
    expect((await tasks(lapsed)).length).toBe(1);
    expect((await tasks(dead)).length).toBe(0);
    expect((await tasks(life)).length).toBe(0);
    expect((await tasks(stopped)).length).toBe(0);
    const trial = await mkOffice({ days: 0.4, trial: true });
    await runRenewalTasks(env);
    expect((await tasks(trial))[0].kind).toBe('call');            // t1 (بكرة)
  });
});

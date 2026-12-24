// tests/audit4.test.js
// الفحص الشامل 2026-12-24 (docs/FULL-AUDIT-2026-12-24.md)
import { describe, it, expect, beforeEach } from 'vitest';
import { env, SELF } from './setup.js';
import { localDay } from '../worker/lib/today.js';

const SETUP_KEY = 'test-setup-key';

async function call(method, path, body, token) {
  const headers = { 'content-type': 'application/json' };
  if (token) headers.authorization = 'Bearer ' + token;
  const r = await SELF.fetch('https://x' + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
  let data = null; try { data = await r.json(); } catch {}
  return { status: r.status, data: data?.data ?? data };
}

async function officeA() {
  const r = await SELF.fetch('https://x/api/auth/setup', {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-setup-key': SETUP_KEY },
    body: JSON.stringify({ office_name: 'A', email: 'a4@a.com', password: 'password123' }),
  });
  const d = await r.json();
  await env.DB.prepare(`INSERT OR REPLACE INTO subscriptions (office_id, plan, status) VALUES (?, 'pro', 'active')`).bind(d.office_id).run();
  const l = await call('POST', '/api/auth/login', { email: 'a4@a.com', password: 'password123' });
  return { office_id: d.office_id, token: l.data.token };
}

beforeEach(() => { env.SETUP_KEY = SETUP_KEY; });

describe('audit 4', () => {
  it('client portal agenda hides sessions of a deleted case', async () => {
    const A = await officeA();
    const client = (await call('POST', '/api/clients', { name: 'موكل بوابة 4', phone: '01011110044' }, A.token)).data.id;
    const mk = async (n) => (await call('POST', '/api/cases', { client_id: client, case_number: n, court: 'محكمة' }, A.token)).data.id;
    const keep = await mk('401/2026');
    const gone = await mk('402/2026');
    const day = localDay(new Date(Date.now() + 5 * 86400000));
    for (const id of [keep, gone]) {
      await env.DB.prepare(`INSERT INTO sessions (case_id, session_date) VALUES (?, ?)`).bind(id, day).run();
    }
    expect((await call('DELETE', '/api/cases/' + gone, null, A.token)).status).toBe(200);

    expect((await call('POST', '/api/clients/invite', { client_id: client }, A.token)).status).toBe(201);
    const row = await env.DB.prepare(`SELECT invite_code FROM client_users WHERE client_id = ?`).bind(client).first();
    const q = await call('POST', '/api/client-portal/quick-login', { code: row.invite_code });
    expect(q.status).toBe(200);
    const ag = await call('GET', '/api/client-portal/agenda', null, q.data.token);
    expect(ag.status).toBe(200);
    const nums = ag.data.map(s => s.case_number);
    expect(nums).toContain('401/2026');
    expect(nums).not.toContain('402/2026');

    // تفاصيل القضية: من غير بيانات المكتب الداخلية
    await env.DB.prepare(`UPDATE cases SET claim_amount = 50000 WHERE id = ?`).bind(keep).run();
    const det = await call('GET', '/api/client-portal/cases/' + keep, null, q.data.token);
    expect(det.status).toBe(200);
    expect(det.data.case.case_number).toBe('401/2026');
    expect(det.data.case).not.toHaveProperty('claim_amount');
    expect(det.data.case).not.toHaveProperty('office_id');
    expect(det.data.case).not.toHaveProperty('branch_id');
    expect((await call('GET', '/api/client-portal/cases/' + gone, null, q.data.token)).status).toBe(404);
  });
});

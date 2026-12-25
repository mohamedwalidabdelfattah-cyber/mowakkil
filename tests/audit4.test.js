// tests/audit4.test.js
// الفحص الشامل 2026-12-24 (docs/FULL-AUDIT-2026-12-24.md)
import { describe, it, expect, beforeEach } from 'vitest';
import { env, SELF } from './setup.js';
import { localDay, addDays } from '../worker/lib/today.js';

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
    const day = addDays(localDay(), 5);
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

  it('internal session note: office sees it, client portal never does; old notes stay visible', async () => {
    const A = await officeA();
    const client = (await call('POST', '/api/clients', { name: 'موكل داخلي', phone: '01011110055' }, A.token)).data.id;
    const caseId = (await call('POST', '/api/cases', { client_id: client, case_number: '501/2026', court: 'محكمة' }, A.token)).data.id;
    const day = addDays(localDay(), 3);
    // جلسة قديمة (قبل الخانة الجديدة): الملاحظة بتفضل باينة للموكل
    await env.DB.prepare(`INSERT INTO sessions (case_id, session_date, notes) VALUES (?, ?, 'تأجيل للإعلان')`).bind(caseId, addDays(localDay(), 9)).run();
    const s = await call('POST', '/api/sessions', { case_id: caseId, session_date: day, notes: 'احضر بالبطاقة', internal_note: 'الموكل متأخر في الدفع' }, A.token);
    expect(s.status).toBeLessThan(300);
    const sid = (await env.DB.prepare(`SELECT id FROM sessions WHERE case_id = ? AND session_date = ?`).bind(caseId, day).first()).id;

    // المكتب: تعديل من غير internal_note ميمسحهاش
    expect((await call('PATCH', '/api/sessions/' + sid, { notes: 'احضر بالبطاقة الأصلية' }, A.token)).status).toBe(200);
    let row = await env.DB.prepare(`SELECT notes, internal_note FROM sessions WHERE id = ?`).bind(sid).first();
    expect(row).toEqual({ notes: 'احضر بالبطاقة الأصلية', internal_note: 'الموكل متأخر في الدفع' });
    const det = await call('GET', '/api/cases/' + caseId + '/profile', null, A.token);
    expect(JSON.stringify(det.data)).toContain('الموكل متأخر في الدفع');

    // البوابة: مفيش أي أثر للملاحظة الداخلية، والملاحظات العادية زي ما هي
    await call('POST', '/api/clients/invite', { client_id: client }, A.token);
    const code = (await env.DB.prepare(`SELECT invite_code FROM client_users WHERE client_id = ?`).bind(client).first()).invite_code;
    const tok = (await call('POST', '/api/client-portal/quick-login', { code })).data.token;
    const views = [
      await call('GET', '/api/client-portal/agenda', null, tok),
      await call('GET', '/api/client-portal/cases', null, tok),
      await call('GET', '/api/client-portal/cases/' + caseId, null, tok),
    ];
    for (const v of views) {
      expect(v.status).toBe(200);
      const txt = JSON.stringify(v.data);
      expect(txt).not.toContain('متأخر في الدفع');
      expect(txt).not.toContain('internal_note');
    }
    expect(JSON.stringify(views[0].data)).toContain('احضر بالبطاقة الأصلية');
    expect(JSON.stringify(views[2].data)).toContain('تأجيل للإعلان');

    // القرار: بيظهر للموكل، والملاحظة الداخلية بتتحفظ معاه
    await env.DB.prepare(`UPDATE sessions SET session_date = ? WHERE id = ?`).bind(addDays(localDay(), -1), sid).run();
    const dec = await call('POST', `/api/sessions/${sid}/decision`, { type: 'judgment', notes: 'حكم لصالح الموكل', internal_note: 'راجع المذكرة' }, A.token);
    expect(dec.status).toBe(200);
    row = await env.DB.prepare(`SELECT notes, internal_note FROM sessions WHERE id = ?`).bind(sid).first();
    expect(row.internal_note).toBe('راجع المذكرة');
    const det2 = await call('GET', '/api/client-portal/cases/' + caseId, null, tok);
    expect(JSON.stringify(det2.data)).toContain('حكم لصالح الموكل');
    expect(JSON.stringify(det2.data)).not.toContain('راجع المذكرة');
  });
});

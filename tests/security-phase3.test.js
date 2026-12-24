// المرحلة 3: سجل الدخول والأمان + التحقق بخطوتين (اختياري). الدخول العادي لازم يفضل زي ما هو.
import { SELF, env } from 'cloudflare:test';
import { describe, it, expect, beforeEach } from 'vitest';
import { hotp, verifyTotp, base32Decode, base32Encode, sealSecret, openSecret, hashRecovery } from '../worker/lib/totp.js';
import { maskIdentifier } from '../worker/routes/auth.js';

describe('TOTP (RFC 6238)', () => {
  it('متجه الاختبار الرسمي: السر 12345678901234567890 عند 59 ثانية = 287082', async () => {
    const secret = base32Encode(new TextEncoder().encode('12345678901234567890'));
    expect(await hotp(secret, 1)).toBe('287082');
    expect(await verifyTotp(secret, '287082', 59000)).toBe(true);
    expect(await verifyTotp(secret, '287082', 59000 + 120000)).toBe(false);
    expect([...base32Decode(secret)].length).toBe(20);
  });
  it('السر متشفّر، والمفتاح الغلط ما يفكّوش', async () => {
    const sealed = await sealSecret({ JWT_SECRET: 'a' }, 'ABCDEFGH');
    expect(sealed).not.toContain('ABCDEFGH');
    expect(await openSecret({ JWT_SECRET: 'a' }, sealed)).toBe('ABCDEFGH');
    expect(await openSecret({ JWT_SECRET: 'b' }, sealed)).toBe(null);
    expect(await hashRecovery('abcde-12345')).toBe(await hashRecovery('ABCDE12345'));
  });
  it('إخفاء المعرّف في محاولات الدخول الغلط', () => {
    expect(maskIdentifier('ahmed@x.com')).toBe('a***@x.com');
    expect(maskIdentifier('01012345678')).toBe('010****5678');
  });
});

const SETUP_KEY = 'test-setup-key';
const post = (path, body, token) => SELF.fetch('https://x' + path, {
  method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: JSON.stringify(body || {}),
});
const get = (path, token) => SELF.fetch('https://x' + path, { headers: { authorization: 'Bearer ' + token } });
const j = r => r.json();
const nowCode = async secret => hotp(secret, Math.floor(Date.now() / 30000));

describe('الدخول والتحقق بخطوتين', () => {
  beforeEach(() => { env.SETUP_KEY = SETUP_KEY; env.JWT_SECRET = 'test-jwt-secret'; });

  it('الدخول العادي زي ما هو، والتفعيل والدخول بالكود وبكود الاسترجاع، والإيقاف بالباسورد', async () => {
    const r0 = await SELF.fetch('https://x/api/auth/setup', {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-setup-key': SETUP_KEY },
      body: JSON.stringify({ office_name: 'مكتب الأمان', email: 'sec@test.com', password: 'password123' }),
    });
    const office = (await j(r0)).office_id;
    await env.DB.prepare(`INSERT OR REPLACE INTO subscriptions (office_id, plan, status) VALUES (?, 'pro', 'active')`).bind(office).run();

    // 1) الدخول العادي: نفس شكل الرد القديم بالظبط
    let d = await j(await post('/api/auth/login', { email: 'sec@test.com', password: 'password123' }));
    expect(Object.keys(d).sort()).toEqual(['name', 'office_id', 'office_status', 'role', 'token', 'trial_ends_at']);
    const token = d.token;
    expect((await j(await get('/api/auth/2fa/status', token))).enabled).toBe(false);

    // محاولة غلط بتظهر في سجل المكتب «الدخول والأمان» من غير الإيميل
    await post('/api/auth/login', { email: 'sec@test.com', password: 'wrong-pass' });
    let log = await j(await get('/api/audit-log?kind=security', token));
    const bad = log.rows.find(x => x.action === 'login_failed');
    expect([bad.action_ar, bad.metadata]).toEqual(['محاولة دخول غلط', null]);

    // 2) التفعيل: كود غلط مرفوض، الصح بيفعّل وبيرجّع 10 أكواد
    const setup = await j(await post('/api/auth/2fa/setup', {}, token));
    expect(setup.uri).toMatch(/^otpauth:\/\/totp\//);
    const row = await env.DB.prepare('SELECT totp_secret FROM users WHERE email = ?').bind('sec@test.com').first();
    expect(row.totp_secret).not.toContain(setup.secret);
    expect((await post('/api/auth/2fa/enable', { code: '000000' }, token)).status).toBe(400);
    const en = await j(await post('/api/auth/2fa/enable', { code: await nowCode(setup.secret) }, token));
    expect(en.recovery_codes.length).toBe(10);

    // 3) الدخول بعد التفعيل: الباسورد لوحده مش بيدّي توكن
    d = await j(await post('/api/auth/login', { email: 'sec@test.com', password: 'password123' }));
    expect([d.need_2fa, d.token]).toEqual([true, undefined]);
    // التذكرة مش بتنفع كتوكن دخول
    expect((await get('/api/cases', d.ticket)).status).toBe(401);
    expect((await post('/api/auth/2fa', { ticket: d.ticket, code: '111111' })).status).toBe(401);
    const ok1 = await j(await post('/api/auth/2fa', { ticket: d.ticket, code: await nowCode(setup.secret) }));
    expect(ok1.token).toBeTruthy();
    expect((await get('/api/cases', ok1.token)).status).toBe(200);

    // كود استرجاع: مرة واحدة بس
    d = await j(await post('/api/auth/login', { email: 'sec@test.com', password: 'password123' }));
    expect((await post('/api/auth/2fa', { ticket: d.ticket, code: en.recovery_codes[0].toLowerCase() })).status).toBe(200);
    expect((await post('/api/auth/2fa', { ticket: d.ticket, code: en.recovery_codes[0] })).status).toBe(401);
    expect((await j(await get('/api/auth/2fa/status', ok1.token))).recovery_left).toBe(9);

    // تذكرة مزوّرة/قديمة
    expect((await post('/api/auth/2fa', { ticket: 'x.y.z', code: '123456' })).status).toBe(401);

    // 4) الإيقاف محتاج الباسورد، وبعده الدخول يرجع عادي
    expect((await post('/api/auth/2fa/disable', { password: 'nope' }, ok1.token)).status).toBe(400);
    expect((await post('/api/auth/2fa/disable', { password: 'password123' }, ok1.token)).status).toBe(200);
    d = await j(await post('/api/auth/login', { email: 'sec@test.com', password: 'password123' }));
    expect(d.token).toBeTruthy();

    log = await j(await get('/api/audit-log?kind=security', ok1.token));
    const acts = log.rows.map(x => x.action);
    for (const a of ['2fa_enabled', '2fa_disabled', '2fa_recovery_used', 'login_2fa_failed', 'login']) expect(acts).toContain(a);
    // مكتب تاني ما يشوفش سجل المكتب ده
    await env.DB.prepare(`INSERT INTO audit_log (office_id, action, entity) VALUES (99021, 'login', 'user')`).run();
    expect(log.rows.every(x => x.id)).toBe(true);
    const all = await j(await get('/api/audit-log?limit=200', ok1.token));
    expect(all.rows.length).toBeGreaterThan(0);
    expect((await env.DB.prepare('SELECT COUNT(*) AS n FROM audit_log WHERE office_id = 99021').first()).n).toBe(1);
  }, 60000);
});

describe('قفل التطبيق (على الجهاز)', () => {
  it('الـ PIN بيتخزن hash بملح، ونفس الرقم بيطلع نفس الـ hash بنفس الملح بس', async () => {
    const { hashPin, validPin } = await import('../web/js/app-lock.js');
    const a = await hashPin('4826');
    expect(a.hash).not.toContain('4826');
    expect((await hashPin('4826', a.salt)).hash).toBe(a.hash);
    expect((await hashPin('4827', a.salt)).hash).not.toBe(a.hash);
    expect((await hashPin('4826')).hash).not.toBe(a.hash);
    expect([validPin('123'), validPin('1234'), validPin('12345678'), validPin('12a4')]).toEqual([false, true, true, false]);
  });
});

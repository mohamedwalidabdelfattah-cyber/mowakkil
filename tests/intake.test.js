// tests/intake.test.js — البداية في دقيقة: التعرف على أعمدة إكسل، تنضيف مسودة الصورة، الاستيراد، القضية التجريبية
import { describe, it, expect, beforeEach } from 'vitest';
import { env, SELF } from './setup.js';
import { detectColumns, parseDateCell, parseTimeCell, buildCaseNumber, rowsToRecords, cleanPhone, normHeader } from '../web/js/import-map.js';
import { normalizeDraft, caseNumberFromText, sessionDateFromText } from '../worker/lib/intake-draft.js';
import { planImport } from '../worker/routes/intake.js';

describe('التعرف على الأعمدة', () => {
  it('عناوين عربي بأشكال مختلفة (همزات، تاء مربوطة، مسافات) بتتربط صح', () => {
    const h = ['م', 'إسم الموكل', 'رقم الموبايل', 'رقم القضيه', 'لسنة', 'المحكمــة', 'الدائرة', 'تاريخ الجلسة القادمة', 'القرار', 'اسم الخصم'];
    const m = detectColumns(h);
    expect(m).toMatchObject({ phone: 2, case_number: 3, case_year: 4, court: 5, circuit: 6, session_notes: 8, opponent_name: 9 });
    expect(m.session_date).toBe(7);
    expect(normHeader('إسم الموكل')).toBe('اسم الموكل');
  });

  it('عمود من غير عنوان واضح: بنعرفه من القيم (تواريخ / موبايلات)', () => {
    const m = detectColumns(['الموكل', 'x', 'y'], [['أ', '15/3/2026', '01012345678'], ['ب', '2026-04-02', '01122334455']]);
    expect(m.session_date).toBe(1);
    expect(m.phone).toBe(2);
  });

  it('التواريخ: مسلسل إكسل، يوم/شهر/سنة، سنة-شهر-يوم، أرقام عربي، وغلط → null', () => {
    expect(parseDateCell(46096)).toBe('2026-03-15');
    expect(parseDateCell('15/3/2026')).toBe('2026-03-15');
    expect(parseDateCell('١٥/٠٣/٢٠٢٦')).toBe('2026-03-15');
    expect(parseDateCell('2026-03-15')).toBe('2026-03-15');
    expect(parseDateCell('15-3-26')).toBe('2026-03-15');
    expect(parseDateCell('31/2/2026')).toBe(null);
    expect(parseDateCell('بكرة')).toBe(null);
  });

  it('الساعة ورقم القضية والموبايل', () => {
    expect(parseTimeCell('9:30 ص')).toBe('09:30');
    expect(parseTimeCell('1 م')).toBe('13:00');
    expect(parseTimeCell(0.375)).toBe('09:00');
    expect(buildCaseNumber('1234', '2025')).toBe('1234 لسنة 2025');
    expect(buildCaseNumber('1234/2025', '')).toBe('1234 لسنة 2025');
    expect(buildCaseNumber('٥٦ لسنه ٢٠٢٤', '')).toBe('56 لسنة 2024');
    expect(cleanPhone('+20 101 234 5678')).toBe('01012345678');
    expect(cleanPhone('1012345678')).toBe('01012345678');
  });

  it('الصفوف → سجلات: الدائرة بتنضم للمحكمة، تاريخ غلط بيتسجل كمشكلة، والصف الفاضي بيتساب', () => {
    const map = { client_name: 0, case_number: 1, case_year: 2, court: 3, circuit: 4, session_date: 5 };
    const { records, problems } = rowsToRecords([
      ['أحمد علي', '100', '2026', 'محكمة الجيزة', '7', '20/1/2027'],
      ['', '', '', '', '', ''],
      ['سارة', '', '', '', '', 'مش تاريخ'],
      ['', '', '', '', '', '1/1/2027'],
    ], map);
    expect(records).toHaveLength(2);
    expect(records[0]).toMatchObject({ client_name: 'أحمد علي', case_number: '100 لسنة 2026', court: 'محكمة الجيزة — الدائرة 7', session_date: '2027-01-20', row: 2 });
    expect(problems.map(p => p.row)).toEqual([4, 5]);
  });
});

describe('مسودة الصورة', () => {
  it('بتشيل القيم المألّفة/الغلط وبتكمّل رقم القضية وتاريخ الجلسة من النص', () => {
    const text = 'صحيفة دعوى ... قيدت برقم 4567 لسنة 2026 مدني كلي ... وحددت لنظرها جلسة يوم الأحد الموافق 12/4/2026';
    const d = normalizeDraft({ kind: 'petition', case: { case_number: '', court: 'محكمة شمال القاهرة', session_date: 'غير مذكور', plaintiffs: ['محمد'], defendants: 'شركة س', claim_amount: '١٠٠,٠٠٠' } }, text);
    expect(d.kind).toBe('petition');
    expect(d.case.case_number).toBe('4567 لسنة 2026');
    expect(d.case.session_date).toBe('2026-04-12');
    expect(d.case.defendants).toEqual(['شركة س']);
    expect(d.case.claim_amount).toBe(100000);
    expect(caseNumberFromText('مفيش')).toBe('');
    expect(sessionDateFromText('بجلسة 2026/05/03')).toBe('2026-05-03');
  });

  it('الرول: سطور بتواريخ صحيحة، ونوع مش معروف → unknown', () => {
    const d = normalizeDraft({ kind: 'roll', sessions: [{ case_number: '12', case_year: '2025', session_date: '2026-02-30' }, { case_number: '13/2025', session_date: '2026-02-03', time: '9' }] });
    expect(d.sessions).toHaveLength(2);
    expect(d.sessions[0].session_date).toBe(null);
    expect(d.sessions[1]).toMatchObject({ case_number: '13 لسنة 2025', session_date: '2026-02-03', session_time: '09:00' });
    expect(d.warnings.length).toBe(1);
    expect(normalizeDraft({ kind: 'hack' }).kind).toBe('unknown');
  });
});

describe('خطة الاستيراد', () => {
  it('الموكل الموجود بالموبايل أو الاسم، والقضية الموجودة، والجلسة المكررة ما بتتكررش', () => {
    const p = planImport([
      { row: 2, client_name: 'أحمد', phone: '01012345678', case_number: '1 لسنة 2026', court: 'الجيزة', session_date: '2026-05-01' },
      { row: 3, client_name: 'أحمد', phone: '01012345678', case_number: '2 لسنة 2026', court: 'الجيزة', session_date: '2026-05-01' },
      { row: 4, client_name: 'منى', phone: '', case_number: '9 لسنة 2025', court: 'الجيزة', session_date: '2026-05-02' },
      { row: 5, client_name: 'جديد', phone: '01199999999', case_number: '', court: '', session_date: null },
    ], {
      clients: [{ id: 7, name: 'منى', phone: null }],
      cases: [{ id: 50, case_number: '9 لسنة 2025', court: 'الجيزة' }],
      sessions: [{ case_id: 50, session_date: '2026-05-02' }],
    });
    expect(p.stat).toEqual({ clients_new: 2, clients_existing: 1, cases_new: 2, cases_existing: 1, sessions_new: 2, sessions_skipped: 1 });
    expect(p.newCases[0].client).toEqual({ tmp: 0 });
    expect(p.newCases[1].client).toEqual({ tmp: 0 }); // نفس الموكل في صفين
  });
});

const SETUP_KEY = 'test-setup-key';
async function makeOffice(plan = 'pro') {
  const r = await SELF.fetch('https://x/api/auth/setup', {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-setup-key': SETUP_KEY },
    body: JSON.stringify({ office_name: 'مكتب الاستيراد', email: 'i@test.com', password: 'password123' }),
  });
  const d = await r.json();
  await env.DB.prepare(`INSERT OR REPLACE INTO subscriptions (office_id, plan, status) VALUES (?, ?, 'active')`).bind(d.office_id, plan).run();
  const login = await SELF.fetch('https://x/api/auth/login', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'i@test.com', password: 'password123' }),
  });
  return { office_id: d.office_id, token: (await login.json()).token };
}
const api = (token, method, path, body) => SELF.fetch('https://x' + path, {
  method, headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined,
});

describe('الاستيراد والتجربة في الـ API', () => {
  beforeEach(() => { env.SETUP_KEY = SETUP_KEY; env.JWT_SECRET = 'test-jwt-secret'; });

  it('dry_run مبيكتبش، والاستيراد بيعمل موكلين وقضايا وجلسات، والمرة التانية مفيش تكرار', async () => {
    const o = await makeOffice();
    const records = [
      { row: 2, client_name: 'أحمد علي', phone: '01012345678', case_number: '10 لسنة 2026', court: 'محكمة الجيزة', session_date: '2027-01-20', session_time: '09:30' },
      { row: 3, client_name: 'أحمد علي', phone: '01012345678', case_number: '11 لسنة 2026', court: 'محكمة الجيزة', session_date: '2027-01-21' },
      { row: 4, client_name: 'سارة', case_number: '', court: '' },
    ];
    const dry = await (await api(o.token, 'POST', '/api/intake/import', { records, dry_run: true })).json();
    expect(dry.stat).toMatchObject({ clients_new: 2, cases_new: 2, sessions_new: 2 });
    expect((await env.DB.prepare('SELECT COUNT(*) c FROM clients WHERE office_id = ?').bind(o.office_id).first()).c).toBe(0);

    const r = await (await api(o.token, 'POST', '/api/intake/import', { records })).json();
    expect(r.stat).toMatchObject({ clients_new: 2, cases_new: 2, sessions_new: 2 });
    const cases = (await (await api(o.token, 'GET', '/api/cases')).json());
    const list = Array.isArray(cases) ? cases : cases.items || cases.cases || [];
    expect(list.length).toBe(2);
    const s = await env.DB.prepare('SELECT s.session_time FROM sessions s JOIN cases c ON c.id = s.case_id WHERE c.office_id = ? ORDER BY s.session_date').bind(o.office_id).all();
    expect(s.results.map(x => x.session_time)).toEqual(['09:30', null]);

    const again = await (await api(o.token, 'POST', '/api/intake/import', { records })).json();
    expect(again.stat).toMatchObject({ clients_new: 0, clients_existing: 3, cases_new: 0, cases_existing: 2, sessions_new: 0, sessions_skipped: 2 });
  });

  it('حدود الباقة: الاستيراد بيترفض كله لو هيعدّي الحد (من غير ما يكتب نص الملف)', async () => {
    const o = await makeOffice('starter');
    const records = Array.from({ length: 51 }, (_, i) => ({ row: i + 2, case_number: `${i + 1} لسنة 2026`, court: 'الجيزة' }));
    const r = await api(o.token, 'POST', '/api/intake/import', { records });
    expect(r.status).toBe(403);
    expect((await r.json()).code).toBe('LIMIT_REACHED');
    expect((await env.DB.prepare('SELECT COUNT(*) c FROM cases WHERE office_id = ?').bind(o.office_id).first()).c).toBe(0);
  });

  it('من غير تسجيل دخول 401، وأكتر من 200 صف 400', async () => {
    expect((await api(null, 'POST', '/api/intake/import', { records: [] })).status).toBe(401);
    expect((await api(null, 'POST', '/api/intake/demo')).status).toBe(401);
    const o = await makeOffice();
    expect((await api(o.token, 'POST', '/api/intake/import', { records: Array(201).fill({ client_name: 'x' }) })).status).toBe(400);
  });

  it('القضية التجريبية: بتتعمل مرة، مش بتتحسب في خطوات البداية، وبتتمسح بجلساتها', async () => {
    const o = await makeOffice();
    const a = await (await api(o.token, 'POST', '/api/intake/demo')).json();
    expect(a.case_id).toBeTruthy();
    expect((await (await api(o.token, 'POST', '/api/intake/demo')).json()).existed).toBe(true);
    expect((await (await api(o.token, 'GET', '/api/intake/demo')).json()).active).toBe(true);
    const onb = await (await api(o.token, 'GET', '/api/office/onboarding')).json();
    expect(onb.steps).toMatchObject({ client: false, case: false, session: false });
    expect((await env.DB.prepare('SELECT COUNT(*) c FROM sessions WHERE case_id = ?').bind(a.case_id).first()).c).toBe(2);

    expect((await api(o.token, 'DELETE', '/api/intake/demo')).status).toBe(200);
    expect((await env.DB.prepare('SELECT COUNT(*) c FROM sessions WHERE case_id = ?').bind(a.case_id).first()).c).toBe(0);
    expect((await env.DB.prepare('SELECT deleted_at FROM cases WHERE id = ?').bind(a.case_id).first()).deleted_at).toBeTruthy();
    expect((await (await api(o.token, 'GET', '/api/intake/demo')).json()).active).toBe(false);
  });
});

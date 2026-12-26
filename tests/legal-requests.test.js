// tests/legal-requests.test.js
// طلبات الإدارات للشؤون القانونية (حسابات الشركات بس) + دور «موظف من الإدارات».
import { describe, it, expect, beforeEach } from 'vitest';
import { env, SELF } from './setup.js';
import { clearAccessCache } from '../worker/lib/permissions.js';
import { checkLegalRequests } from '../worker/services/notification-jobs.js';
import { slaDue, canMove, isOverdue } from '../web/js/legal-requests.js';

let n = 1300;
async function call(method, path, body, token, headers = {}) {
  const h = { 'content-type': 'application/json', ...headers };
  if (token) h.authorization = 'Bearer ' + token;
  const r = await SELF.fetch('https://x' + path, { method, headers: h, body: body ? (typeof body === 'string' || body instanceof Uint8Array ? body : JSON.stringify(body)) : undefined });
  let data = null; try { data = await r.json(); } catch {}
  return { status: r.status, data: data?.data ?? data, error: data?.error };
}
const signup = (extra = {}) => (++n, call('POST', '/api/signup', {
  office_name: 'حساب ' + n, full_name: 'مدير ' + n, phone: '012' + String(52000000 + n * 7717), password: 'password123', country: 'EG', ...extra,
}, null, { 'cf-connecting-ip': '10.10.' + (n % 250) + '.1' }));
async function company() {
  const s = await signup({ org_type: 'company', org_size: 'team', sector: 'real_estate' });
  expect(s.status).toBe(201);
  return { office_id: s.data.office_id, token: s.data.token, user_id: s.data.user?.id };
}
async function member(owner, role = 'lawyer', extra = {}) {
  ++n;
  const phone = '015' + String(62000000 + n * 6113);
  const r = await call('POST', '/api/team', { full_name: 'عضو ' + n, phone, password: 'password123', role, ...extra }, owner.token);
  if (r.status !== 201) return { status: r.status, error: r.error };
  clearAccessCache();
  const l = await call('POST', '/api/auth/login', { email: phone, password: 'password123' });
  expect(l.status).toBe(200);
  return { id: r.data.id, token: l.data.token };
}
beforeEach(() => { env.JWT_SECRET = 'test-jwt-secret'; clearAccessCache(); });

describe('حسابات المواعيد (ملف مشترك)', () => {
  it('مدة الرد حسب الأولوية، والنقلات، والتأخير', () => {
    expect(slaDue('urgent', '2027-01-10')).toBe('2027-01-11');
    expect(slaDue('normal', '2027-01-30')).toBe('2027-02-06');
    expect(slaDue('low', '2027-01-10', '2027-01-12')).toBe('2027-01-12');
    expect(slaDue('low', '2027-01-10', '2027-01-01')).toBe('2027-01-24'); // ميعاد فات → المدة العادية
    expect(canMove('new', 'done')).toBe(true);
    expect(canMove('done', 'rejected')).toBe(false);
    expect(isOverdue({ status: 'in_review', due_date: '2027-01-01' }, '2027-01-02')).toBe(true);
    expect(isOverdue({ status: 'done', due_date: '2027-01-01' }, '2027-01-02')).toBe(false);
  });
});

describe('طلبات الإدارات', () => {
  it('المكتب: 404 على كل المسارات، ودور «موظف من الإدارات» مش متاح له', async () => {
    const f = await signup();
    const t = f.data.token;
    expect((await call('GET', '/api/legal-requests', null, t)).status).toBe(404);
    expect((await call('POST', '/api/legal-requests', { title: 'x' }, t)).status).toBe(404);
    expect((await call('GET', '/api/legal-requests/summary', null, t)).status).toBe(404);
    const m = await member({ token: t }, 'requester');
    expect(m.status).toBe(400);
    const roles = (await call('GET', '/api/team', null, t)).data.roles.map(r => r.id);
    expect(roles).not.toContain('requester');
  });

  it('الموظف: يقدّم ويتابع طلباته بس — وكل حاجة تانية مقفولة', async () => {
    const c = await company();
    expect((await call('GET', '/api/team', null, c.token)).data.roles.map(r => r.id)).toContain('requester');
    const emp = await member(c, 'requester', { department: 'المشتريات' });
    const emp2 = await member(c, 'requester', { department: 'المبيعات' });
    const law = await member(c, 'lawyer');

    // مقفول: القضايا، الجهات، المستندات، الإعدادات، العقود، الفريق، لوحة التحكم
    for (const p of ['/api/cases', '/api/clients', '/api/documents', '/api/settings', '/api/contracts', '/api/team/directory', '/api/dashboard', '/api/calendar/events?from=2027-01-01&to=2027-01-31']) {
      expect((await call('GET', p, null, emp.token)).status, p).toBe(403);
    }
    expect((await call('GET', '/api/team/me', null, emp.token)).data.role).toBe('requester');
    expect((await call('GET', '/api/legal-requests/summary', null, emp.token)).status).toBe(403);
    expect((await call('GET', '/api/legal-requests/report', null, emp.token)).status).toBe(403);

    // تقديم: الإدارة من حسابه، والربط والسرية والتكليف بيتجاهلوا
    expect((await call('POST', '/api/legal-requests', { description: 'x' }, emp.token)).status).toBe(400);
    expect((await call('POST', '/api/legal-requests', { title: 'x', request_type: 'hack' }, emp.token)).status).toBe(400);
    const r = await call('POST', '/api/legal-requests', {
      title: 'مراجعة عقد توريد أسمنت', request_type: 'contract_review', priority: 'high', description: 'مرفق المسودة',
      assigned_to: law.id, confidential: 1, case_id: 999,
    }, emp.token);
    expect(r.status).toBe(201);
    expect(r.data.ref_no).toMatch(/^\d{4}-0001$/);
    const row = await env.DB.prepare('SELECT department, requester_name, assigned_to, confidential, case_id, requested_by, due_date FROM legal_requests WHERE id = ?').bind(r.data.id).first();
    expect(row).toMatchObject({ department: 'المشتريات', assigned_to: null, confidential: 0, case_id: null, requested_by: emp.id });
    expect(row.requester_name).toBeTruthy();
    // إشعار عام للفريق (مش للموظفين)
    const nn = await env.DB.prepare(`SELECT user_id FROM notifications WHERE type = 'legal_request_new' AND reference_id = ?`).bind(r.data.id).first();
    expect(nn.user_id).toBeNull();
    const empNotifs = (await call('GET', '/api/notifications', null, emp.token)).data;
    expect((empNotifs.items || empNotifs).some(x => x.type === 'legal_request_new')).toBe(false);

    // موظف تاني ميشوفش طلب زميله
    expect((await call('GET', `/api/legal-requests/${r.data.id}`, null, emp2.token)).status).toBe(404);
    expect((await call('GET', '/api/legal-requests', null, emp2.token)).data.items).toHaveLength(0);
    expect((await call('GET', '/api/legal-requests', null, emp.token)).data.items).toHaveLength(1);
    // الموظف مش بيغيّر حالة ولا يعدّل ولا يحذف
    expect((await call('POST', `/api/legal-requests/${r.data.id}/status`, { to: 'done' }, emp.token)).status).toBe(403);
    expect((await call('PATCH', `/api/legal-requests/${r.data.id}`, { priority: 'urgent' }, emp.token)).status).toBe(403);
    expect((await call('DELETE', `/api/legal-requests/${r.data.id}`, null, emp.token)).status).toBe(403);
  });

  it('الفريق: تكليف، طلب معلومات، رد الموظف بيرجّعه للدراسة، ردود داخلية مخفية، وقفل بنتيجة', async () => {
    const c = await company();
    const emp = await member(c, 'requester', { department: 'الموارد البشرية' });
    const law = await member(c, 'lawyer');
    const sec = await member(c, 'secretary');
    const id = (await call('POST', '/api/legal-requests', { title: 'عقد عمل مدير', request_type: 'contract_draft' }, emp.token)).data.id;

    expect((await call('PATCH', `/api/legal-requests/${id}`, { assigned_to: emp.id }, c.token)).status).toBe(400); // الموظف مش من الفريق
    expect((await call('PATCH', `/api/legal-requests/${id}`, { assigned_to: law.id, priority: 'urgent' }, c.token)).status).toBe(200);
    const asg = await env.DB.prepare(`SELECT user_id FROM notifications WHERE type = 'legal_request_assigned' AND reference_id = ?`).bind(id).first();
    expect(asg.user_id).toBe(law.id);
    expect((await call('POST', `/api/legal-requests/${id}/status`, { to: 'in_review' }, sec.token)).status).toBe(403); // السكرتير عرض بس
    expect((await call('POST', `/api/legal-requests/${id}/status`, { to: 'needs_info' }, law.token)).status).toBe(400); // لازم يكتب المطلوب
    expect((await call('POST', `/api/legal-requests/${id}/status`, { to: 'needs_info', note: 'ابعت المرتب والمزايا' }, law.token)).status).toBe(200);
    expect((await call('POST', `/api/legal-requests/${id}/comments`, { note: 'ملاحظة داخلية: الراتب عالي' }, law.token)).data.internal).toBe(true);

    const upd = await env.DB.prepare(`SELECT title FROM notifications WHERE type = 'legal_request_update' AND user_id = ? AND reference_id = ?`).bind(emp.id, id).first();
    expect(upd.title).toContain('محتاجين منك معلومات');
    const seen = (await call('GET', `/api/legal-requests/${id}`, null, emp.token)).data;
    expect(seen.request.status).toBe('needs_info');
    expect(seen.events.some(e => (e.note || '').includes('داخلية'))).toBe(false);
    expect(seen.events.some(e => (e.note || '').includes('المرتب'))).toBe(true);
    expect(seen.request.assigned_to).toBe(law.id);
    expect(seen.events.every(e => e.user_id === undefined)).toBe(true);

    const rep = await call('POST', `/api/legal-requests/${id}/comments`, { note: '50 ألف + عربية', internal: 1 }, emp.token);
    expect(rep.data).toMatchObject({ status: 'in_review', internal: false });
    const toLaw = await env.DB.prepare(`SELECT COUNT(*) AS n FROM notifications WHERE type = 'legal_request_update' AND user_id = ? AND reference_id = ?`).bind(law.id, id).first();
    expect(toLaw.n).toBe(1);

    expect((await call('POST', `/api/legal-requests/${id}/status`, { to: 'done', note: 'العقد جاهز ومرفق' }, law.token)).status).toBe(200);
    const closed = await env.DB.prepare('SELECT status, resolution, closed_at, first_response_at FROM legal_requests WHERE id = ?').bind(id).first();
    expect(closed).toMatchObject({ status: 'done', resolution: 'العقد جاهز ومرفق' });
    expect(closed.closed_at && closed.first_response_at).toBeTruthy();
    expect((await call('POST', `/api/legal-requests/${id}/status`, { to: 'rejected' }, law.token)).status).toBe(400);
    expect((await call('POST', `/api/legal-requests/${id}/status`, { to: 'in_review' }, law.token)).status).toBe(200); // إعادة فتح

    // الربط بعقد وقضية من نفس الحساب بس
    const other = await company();
    const foreignCase = (await call('POST', '/api/cases', { case_number: 'X' }, other.token)).data.id;
    expect((await call('PATCH', `/api/legal-requests/${id}`, { case_id: foreignCase }, law.token)).status).toBe(400);
    const k = (await call('POST', '/api/contracts', { title: 'عقد عمل' }, law.token)).data.id;
    expect((await call('PATCH', `/api/legal-requests/${id}`, { contract_id: k }, law.token)).status).toBe(200);
    expect((await call('GET', `/api/legal-requests/${id}`, null, law.token)).data.request.contract_title).toBe('عقد عمل');
    expect((await call('GET', `/api/legal-requests/${id}`, null, emp.token)).data.request.contract_id).toBeUndefined();
    // حساب تاني ميشوفش ولا يعدّل
    expect((await call('GET', `/api/legal-requests/${id}`, null, other.token)).status).toBe(404);
    expect((await call('POST', `/api/legal-requests/${id}/comments`, { note: 'x' }, other.token)).status).toBe(404);
  });

  it('السري: للمسؤول واللي عمله والمالك بس — في القايمة والملف والأرقام', async () => {
    const c = await company();
    const a = await member(c, 'lawyer');
    const b = await member(c, 'lawyer');
    const id = (await call('POST', '/api/legal-requests', { title: 'تحقيق داخلي', confidential: 1, assigned_to: a.id }, c.token)).data.id;
    expect((await call('GET', `/api/legal-requests/${id}`, null, a.token)).status).toBe(200);
    expect((await call('GET', `/api/legal-requests/${id}`, null, b.token)).status).toBe(404);
    expect((await call('GET', '/api/legal-requests', null, b.token)).data.items).toHaveLength(0);
    expect((await call('GET', '/api/legal-requests/summary', null, b.token)).data.open).toBe(0);
    expect((await call('GET', '/api/legal-requests/summary', null, c.token)).data.open).toBe(1);
    const nb = await env.DB.prepare(`SELECT COUNT(*) AS n FROM notifications WHERE type = 'legal_request_new' AND reference_id = ?`).bind(id).first();
    expect(nb.n).toBe(0);
  });

  it('الملفات: الموظف يرفع ويحمّل ملف طلبه بس، والمتأخر بيتنبه مرة في اليوم، والتقرير', async () => {
    const c = await company();
    const emp = await member(c, 'requester', { department: 'المالية' });
    const emp2 = await member(c, 'requester');
    const id = (await call('POST', '/api/legal-requests', { title: 'إنذار لعميل متأخر', request_type: 'dispute', priority: 'urgent' }, emp.token)).data.id;
    // رفع (التخزين في الاختبار ممكن ميكونش متاح — بنقبل نجاح أو فشل التخزين بس من غير ما يتربط)
    const up = await SELF.fetch(`https://x/api/legal-requests/${id}/files?file_name=letter.pdf`, {
      method: 'POST', headers: { authorization: 'Bearer ' + emp.token, 'content-type': 'application/pdf' }, body: new Uint8Array([37, 80, 68, 70, 45, 49]),
    });
    if (up.status === 201) {
      const docId = (await up.json()).id;
      const one = (await call('GET', `/api/legal-requests/${id}`, null, emp.token)).data;
      expect(one.files.map(f => f.id)).toContain(docId);
      expect((await call('GET', `/api/legal-requests/${id}/files/${docId}`, null, emp2.token)).status).toBe(404);
      expect((await call('GET', `/api/documents/${docId}/download`, null, emp.token)).status).toBe(403);
    } else {
      const links = await env.DB.prepare('SELECT COUNT(*) AS n FROM legal_request_files WHERE request_id = ?').bind(id).first();
      expect(links.n).toBe(0);
    }
    expect((await SELF.fetch(`https://x/api/legal-requests/${id}/files?file_name=x.pdf`, { method: 'POST', headers: { authorization: 'Bearer ' + emp2.token, 'content-type': 'application/pdf' }, body: new Uint8Array([1]) })).status).toBe(404);

    // متأخر
    await env.DB.prepare(`UPDATE legal_requests SET due_date = '2020-01-01' WHERE id = ?`).bind(id).run();
    expect(await checkLegalRequests(env)).toBeGreaterThanOrEqual(1);
    const before = await env.DB.prepare(`SELECT COUNT(*) AS n FROM notifications WHERE type = 'legal_request_overdue' AND reference_id = ?`).bind(id).first();
    await checkLegalRequests(env);
    const after = await env.DB.prepare(`SELECT COUNT(*) AS n FROM notifications WHERE type = 'legal_request_overdue' AND reference_id = ?`).bind(id).first();
    expect(after.n).toBe(before.n);
    expect((await call('GET', '/api/legal-requests?filter=overdue', null, c.token)).data.items.map(x => x.id)).toContain(id);

    const rep = (await call('GET', '/api/legal-requests/report', null, c.token)).data;
    expect(rep.total.total).toBe(1);
    expect(rep.total.overdue).toBe(1);
    expect(rep.by_department[0]).toMatchObject({ department: 'المالية', total: 1 });
    expect(rep.by_type[0].type).toBe('dispute');
  });
});

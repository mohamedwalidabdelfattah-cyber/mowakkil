import { passwordVersion } from './auth.js';
// worker/lib/sa-permissions.js
// صلاحيات فريق لوحة الإدارة (المالك + موظفين السيلز/التليسيلز).
// كل طلب على /api/superadmin/* بيعدّي على saPermFor() في worker/index.js — أي مسار مش متعرّف هنا = للمالك بس.

import { fail } from './response.js';

export const SA_PERMISSIONS = {
  'offices.view_all':     'يشوف كل العملاء (من غيرها: العملاء المتوزعين عليه بس)',
  'offices.contact':      'يشوف تليفون وإيميل كل العملاء اللي قدامه',
  'offices.manage':       'يمدّد التجربة ويغيّر حالة المكتب وباقته',
  'offices.export':       'يصدّر قايمة العملاء Excel',
  'users.reset_password': 'يغيّر كلمات سر مستخدمين المكاتب وطلبات «نسيت كلمة السر»',
  'followup.send':        'رسايل متابعة التجربة (واتساب)',
  'followup.templates':   'يعدّل قوالب رسايل المتابعة',
  'work.assign':          'يوزّع الشغل على الفريق',
  'team.monitor':         'يشوف أداء الفريق وسجل شغل كل واحد',
  'payments.view':        'يشوف طلبات الدفع',
  'payments.approve':     'يقبل ويرفض طلبات الدفع',
  'sources.view':         'يشوف الإحصائيات ومصادر التسجيل',
  'system.manage':        'أقسام النظام: الذكاء الاصطناعي والقوانين والتنبيهات',
};

// قوالب جاهزة بيختار منها المالك وبعدين يعدّل
export const SA_PRESETS = {
  telesales: ['followup.send'],
  sales: ['offices.view_all', 'offices.contact', 'followup.send', 'offices.manage'],
  supervisor: ['offices.view_all', 'offices.contact', 'followup.send', 'followup.templates', 'work.assign', 'team.monitor', 'offices.export', 'payments.view'],
};

export function cleanPermissions(list) {
  return [...new Set((Array.isArray(list) ? list : []).filter(k => k in SA_PERMISSIONS))];
}

// ANY = أي حد من الفريق (والنطاق بيتحدد جوه الـ handler)، OWNER = المالك بس
const ANY = '*', OWNER = 'owner';
const P = '/api/superadmin';
const RULES = [
  ['GET',    `${P}/me`, ANY],
  ['POST',   `${P}/me/password`, ANY], // كل واحد بيغيّر كلمة سره هو بس (بالقديمة)
  ['GET',    `${P}/me/2fa`, ANY], // التحقق بخطوتين: كل واحد لحسابه هو بس
  ['POST',   /^\/api\/superadmin\/me\/2fa\/(setup|enable|recovery|disable)$/, ANY],
  ['GET',    `${P}/stats`, 'sources.view'],
  // العملاء المحتملين (المستوردين من Excel): الموظف بيشوف المتوزّع عليه بس، والاستيراد والتوزيع بصلاحية توزيع الشغل
  // إشعارات الفريق: الجهاز لأي عضو، والإعدادات للمالك
  ['GET',    `${P}/notify/push`, ANY],
  ['POST',   `${P}/notify/push/subscribe`, ANY],
  ['POST',   `${P}/notify/push/unsubscribe`, ANY],
  ['POST',   `${P}/notify/push/test`, ANY],
  ['GET',    `${P}/notify/settings`, OWNER],
  ['PUT',    `${P}/notify/settings`, OWNER],
  ['GET',    `${P}/leads`, ANY],
  ['GET',    `${P}/leads/batches`, ANY],
  ['POST',   `${P}/leads/import`, 'work.assign'],
  ['POST',   `${P}/leads/assign`, 'work.assign'],
  ['POST',   /^\/api\/superadmin\/leads\/batches\/\d+\/undo$/, 'work.assign'],
  ['POST',   `${P}/leads/delete`, 'work.assign'],
  ['POST',   /^\/api\/superadmin\/leads\/batches\/\d+\/delete$/, 'work.assign'],
  ['PATCH',  /^\/api\/superadmin\/leads\/\d+$/, ANY],
  ['GET',    /^\/api\/superadmin\/leads\/\d+\/activities$/, ANY],
  ['POST',   /^\/api\/superadmin\/leads\/\d+\/activity$/, ANY],
  // شات الفريق: أي حد من الفريق (النطاق جوه الـ handler: عضوية الغرفة)
  ['GET',    `${P}/chat/rooms`, ANY],
  ['POST',   `${P}/chat/rooms`, ANY],
  ['GET',    `${P}/chat/unread`, ANY],
  ['GET',    /^\/api\/superadmin\/chat\/rooms\/\d+\/messages$/, ANY],
  ['POST',   /^\/api\/superadmin\/chat\/rooms\/\d+\/messages$/, ANY],
  ['POST',   /^\/api\/superadmin\/chat\/rooms\/\d+\/members$/, ANY],
  ['DELETE', /^\/api\/superadmin\/chat\/messages\/\d+$/, ANY],
  ['GET',    `${P}/insights`, 'sources.view'],
  ['GET',    `${P}/revenue`, 'payments.approve'],
  ['GET',    `${P}/users`, 'users.reset_password'],
  ['GET',    `${P}/audit`, OWNER],
  ['GET',    `${P}/offices/export`, 'offices.export'],
  ['GET',    `${P}/offices`, ANY],
  ['GET',    /^\/api\/superadmin\/offices\/\d+$/, ANY],
  ['GET',    /^\/api\/superadmin\/offices\/\d+\/users$/, ANY],
  ['GET',    /^\/api\/superadmin\/offices\/\d+\/history$/, ANY],
  ['PATCH',  /^\/api\/superadmin\/offices\/\d+$/, 'offices.manage'],
  ['POST',   /^\/api\/superadmin\/offices\/\d+\/change-plan$/, 'offices.manage'],
  ['GET',    `${P}/subscriptions`, 'payments.view'],
  ['GET',    `${P}/referrals`, 'offices.manage'], // «ادعُ واكسب» (الإعدادات PUT للمالك بس)
  ['POST',   /^\/api\/superadmin\/referrals\/\d+\/decide$/, 'offices.manage'],
  ['POST',   /^\/api\/superadmin\/offices\/\d+\/subscription$/, 'offices.manage'],
  ['DELETE', /^\/api\/superadmin\/offices\/\d+$/, OWNER],
  ['PATCH',  /^\/api\/superadmin\/users\/\d+\/reset-password$/, 'users.reset_password'],
  ['POST',   /^\/api\/superadmin\/users\/\d+\/support$/, 'users.reset_password'],
  ['GET',    `${P}/password-requests`, 'users.reset_password'],
  ['POST',   /^\/api\/superadmin\/password-requests\/\d+\/dismiss$/, 'users.reset_password'],
  ['GET',    `${P}/payment-requests`, 'payments.view'],
  ['GET',    /^\/api\/superadmin\/payment-requests\/\d+$/, 'payments.view'],
  ['POST',   /^\/api\/superadmin\/payment-requests\/\d+\/(approve|reject)$/, 'payments.approve'],
  ['GET',    `${P}/followups`, 'followup.send'],
  ['POST',   /^\/api\/superadmin\/followups\/\d+\/sent$/, 'followup.send'],
  ['PATCH',  /^\/api\/superadmin\/followups\/\d+$/, 'followup.send'],
  ['GET',    `${P}/followup-templates`, 'followup.send'],
  ['POST',   `${P}/followup-templates`, 'followup.templates'],
  ['PATCH',  /^\/api\/superadmin\/followup-templates\/\d+$/, 'followup.templates'],
  ['DELETE', /^\/api\/superadmin\/followup-templates\/\d+$/, 'followup.templates'],
  ['GET',    `${P}/signup-sources`, 'sources.view'],
  // الشغل: كل موظف بيشوف شغله؛ شغل غيره أو التوزيع بالصلاحيات (جوه الـ handler)
  ['GET',    `${P}/crm`, ANY],
  ['GET',    `${P}/sales`, ANY],
  ['PUT',    `${P}/sales/settings`, OWNER],
  ['GET',    `${P}/clients`, ANY],
  ['GET',    /^\/api\/superadmin\/clients\/(office|lead)\/\d+$/, ANY],
  ['GET',    `${P}/work/tasks`, ANY],
  ['GET',    `${P}/work/today`, ANY],
  ['PATCH',  /^\/api\/superadmin\/work\/tasks\/\d+$/, ANY],
  ['POST',   `${P}/work/contacts`, ANY],
  ['POST',   `${P}/work/assign`, 'work.assign'],
  ['POST',   /^\/api\/superadmin\/team\/\d+\/reassign$/, 'work.assign'],
  ['GET',    `${P}/team/performance`, 'team.monitor'],
  ['GET',    `${P}/team/agents`, ANY],
  // إدارة الفريق نفسه: المالك بس
  ['GET',    `${P}/team`, OWNER],
  ['POST',   `${P}/team`, OWNER],
  ['PATCH',  /^\/api\/superadmin\/team\/\d+$/, OWNER],
  // أقسام النظام
  ['GET',    `${P}/ai/health`, 'system.manage'],
  ['POST',   `${P}/ai/reindex-laws`, 'system.manage'],
  ['GET',    `${P}/alerts`, 'system.manage'],
  ['POST',   `${P}/alerts/test`, 'system.manage'],
  ['GET',    `${P}/laws`, 'system.manage'],
  ['POST',   `${P}/laws/import`, 'system.manage'],
  ['PATCH',  `${P}/laws/status`, 'system.manage'],
  ['POST',   `${P}/laws/ocr`, 'system.manage'],
  ['GET',    `${P}/radar`, 'system.manage'],
  ['POST',   `${P}/radar/run`, 'system.manage'],
  ['PATCH',  `${P}/radar`, 'system.manage'],
];

export function saPermFor(method, path) {
  for (const [m, p, perm] of RULES) {
    if (m !== method) continue;
    if (typeof p === 'string' ? p === path : p.test(path)) return perm;
  }
  return OWNER; // أي حاجة جديدة مش متعرّفة = مقفولة على المالك لحد ما تتضاف هنا
}

// ============================================================
// تحميل حساب الإدارة من القاعدة (مش من التوكن) → الإيقاف وتغيير الصلاحيات بيسري في خلال 20 ثانية
// ============================================================
const SA_CACHE = new Map();
export async function loadSuperAdmin(env, payload) {
  const id = Number(payload?.admin_id);
  if (!id) return null;
  const hit = SA_CACHE.get(id);
  let row;
  if (hit && hit.exp > Date.now()) row = hit.row;
  else {
    row = await env.DB.prepare(
      `SELECT id, full_name, email, job_title, role, permissions, active, salt FROM super_admins WHERE id = ?`
    ).bind(id).first();
    if (SA_CACHE.size > 200) SA_CACHE.clear();
    SA_CACHE.set(id, { row, exp: Date.now() + 20_000 });
  }
  if (!row || row.active === 0) return null;
  // كلمة السر اتغيّرت بعد التوكن ده → يبطل (التوكنات القديمة اللي مفيهاش pv بتفضل شغالة لحد ما تخلص)
  if (payload.pv !== undefined && payload.pv !== passwordVersion(row.salt)) return null;
  const isOwner = (row.role || 'owner') === 'owner';
  let perms = [];
  try { perms = cleanPermissions(JSON.parse(row.permissions || '[]')); } catch {}
  return {
    super: true, admin_id: row.id, name: row.full_name, email: row.email, job_title: row.job_title,
    role: isOwner ? 'owner' : 'staff', isOwner,
    perms: isOwner ? Object.keys(SA_PERMISSIONS) : perms,
  };
}
export function forgetSuperAdmin(id) { SA_CACHE.delete(Number(id)); }

export function saCan(sa, perm) {
  if (!sa) return false;
  if (sa.isOwner) return true;
  if (perm === ANY) return true;
  if (perm === OWNER) return false;
  return sa.perms.includes(perm);
}

export function denied(env, request) {
  return fail(env, 'مش عندك صلاحية للإجراء ده — كلّم صاحب النظام', 403, { code: 'PERMISSION_DENIED' }, request);
}

// ============================================================
// نطاق العملاء: الموظف من غير offices.view_all بيشوف العملاء المتوزعين عليه بس
// ============================================================
export function seesAll(sa) { return saCan(sa, 'offices.view_all'); }

// شرط SQL يتحط بعد WHERE (alias المكتب = o) + الـ binds بتاعته
export function officeScope(sa, alias = 'o') {
  if (seesAll(sa)) return { sql: '', binds: [] };
  return { sql: ` AND ${alias}.id IN (SELECT office_id FROM office_followup WHERE assigned_to = ?)`, binds: [sa.admin_id] };
}

export async function canSeeOffice(env, sa, officeId) {
  if (seesAll(sa)) return true;
  const r = await env.DB.prepare('SELECT 1 AS ok FROM office_followup WHERE office_id = ? AND assigned_to = ?')
    .bind(officeId, sa.admin_id).first();
  return !!r;
}

// بيانات التواصل: صلاحية offices.contact، أو العميل متوزّع عليه هو (لازم يكلّمه)
export function maskContact(sa, row, assignedTo) {
  if (saCan(sa, 'offices.contact') || (assignedTo != null && Number(assignedTo) === Number(sa.admin_id))) return row;
  const out = { ...row };
  for (const k of ['owner_phone', 'owner_email', 'office_phone', 'office_email', 'phone', 'email']) {
    if (out[k]) out[k] = null;
  }
  out.contact_hidden = true;
  return out;
}

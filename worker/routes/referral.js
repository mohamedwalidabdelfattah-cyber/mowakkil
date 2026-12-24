// worker/routes/referral.js — «ادعُ واكسب»: شاشة المكتب + إدارة البرنامج من لوحة الإدارة
import { ok, fail } from '../lib/response.js';
import { safeJson, toInt } from '../lib/validation.js';
import { audit } from '../lib/audit.js';
import { loadReferral, sanitizeReferral, officeCode, rewardReferral, resolveReferral, REFERRAL_KEY } from '../lib/referral.js';
import { checkRateLimit } from '../lib/rate-limit.js';
import { officeScope, canSeeOffice } from '../lib/sa-permissions.js';

const STATUS_AR = { signed: 'سجّل — مستني أول اشتراك', review: 'تحت المراجعة', rewarded: 'اتضافت المكافأة', rejected: 'مرفوضة', revoked: 'اتلغت', capped: 'وصلت للحد السنوي' };

// ── المكتب ──
async function myReferral({ env, officeId, request }) {
  const cfg = await loadReferral(env);
  if (!cfg.enabled) return ok(env, { enabled: false });
  const code = await officeCode(env, officeId);
  const { results } = await env.DB.prepare(
    `SELECT r.status, r.reward_days, r.created_at, r.rewarded_at, COALESCE(o.name_ar, o.name) AS office_name
     FROM referrals r JOIN offices o ON o.id = r.invitee_office_id
     WHERE r.referrer_office_id = ? ORDER BY r.id DESC LIMIT 100`
  ).bind(officeId).all();
  const rows = (results || []).map(r => ({ ...r, status_ar: STATUS_AR[r.status] || r.status }));
  const origin = request.headers.get('origin') || 'https://mowakkil-2026.pages.dev';
  const site = /^https:\/\/[\w.-]+$/.test(origin) ? origin : 'https://mowakkil-2026.pages.dev';
  return ok(env, {
    enabled: true, code, link: `${site}/signup?ref=${code}`,
    rules: { inviter_days: cfg.inviter_days, trigger: cfg.trigger, invitee_trial_days: cfg.invitee_trial_days, yearly_cap_days: cfg.yearly_cap_days },
    stats: {
      invited: rows.length,
      paid: rows.filter(r => r.status === 'rewarded' || r.status === 'capped').length,
      days_earned: rows.reduce((s, r) => s + (r.status === 'rewarded' ? r.reward_days || 0 : 0), 0),
    },
    rows,
  });
}

export const routes = [
  { method: 'GET', path: '/api/referral', handler: myReferral, adminOnly: true },
];

// ── صفحة التسجيل (من غير دخول): الكود صالح؟ — مش بيقول اسم المكتب اللي عزمه
async function checkCode({ env, url, request }) {
  const ip = request.headers.get('cf-connecting-ip') || 'unknown';
  if (!(await checkRateLimit(env, `refcheck:${ip}`, 20, 60))) return fail(env, 'حاول تاني بعد دقيقة', 429);
  const r = await resolveReferral(env, url.searchParams.get('code')).catch(() => null);
  return ok(env, r ? { valid: true, trial_days: r.trialDays } : { valid: false });
}
export const publicRoutes = [
  { method: 'GET', path: '/api/referral/check', handler: checkCode },
];

// ── لوحة الإدارة ──
async function saList({ env, superAdmin }) {
  const cfg = await loadReferral(env);
  const scope = officeScope(superAdmin, 'a');
  const { results } = await env.DB.prepare(
    `SELECT r.*, COALESCE(a.name_ar, a.name) AS referrer_name, COALESCE(b.name_ar, b.name) AS invitee_name
     FROM referrals r JOIN offices a ON a.id = r.referrer_office_id JOIN offices b ON b.id = r.invitee_office_id
     WHERE 1 = 1 ${scope.sql}
     ORDER BY CASE r.status WHEN 'review' THEN 0 ELSE 1 END, r.id DESC LIMIT 300`
  ).bind(...scope.binds).all().catch(() => ({ results: [] }));
  return ok(env, { settings: cfg, rows: (results || []).map(r => ({ ...r, status_ar: STATUS_AR[r.status] || r.status })) });
}

async function saSettings({ request, env, superAdmin }) {
  const b = await safeJson(request);
  const cfg = sanitizeReferral(b);
  await env.DB.prepare(
    `INSERT INTO platform_settings (key, value, updated_by, updated_at) VALUES (?,?,?,datetime('now'))
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at`
  ).bind(REFERRAL_KEY, JSON.stringify(cfg), superAdmin.admin_id).run();
  await audit(env, { action: 'referral_settings', entity: 'platform', request, metadata: { by: superAdmin.admin_id, ...cfg } });
  return ok(env, cfg);
}

async function saDecide({ request, env, params, superAdmin }) {
  const id = toInt(params[0]);
  const b = await safeJson(request);
  const r = id && await env.DB.prepare('SELECT * FROM referrals WHERE id = ?').bind(id).first();
  if (!r || !(await canSeeOffice(env, superAdmin, r.referrer_office_id))) return fail(env, 'الدعوة مش موجودة', 404);
  const note = String(b?.note || '').trim().slice(0, 300) || null;
  if (b?.action === 'approve') {
    // موافقة على دعوة تحت المراجعة: لو المكتب الجديد دفع → المكافأة دلوقتي، وإلا ترجع «مستنية أول اشتراك»
    if (r.status !== 'review') return fail(env, 'الدعوة مش تحت المراجعة', 409);
    if (r.paid_at) await rewardReferral(env, r.invitee_office_id, { by: superAdmin.admin_id });
    else await env.DB.prepare(`UPDATE referrals SET status = 'signed', note = ?, decided_by = ? WHERE id = ? AND status = 'review'`).bind(note, superAdmin.admin_id, id).run();
  } else if (b?.action === 'reject' || b?.action === 'revoke') {
    // الإلغاء بيعلّم السجل بس — الأيام اللي اتضافت بتتشال يدوي من «الاشتراكات» لو لزم
    await env.DB.prepare(`UPDATE referrals SET status = ?, note = ?, decided_by = ? WHERE id = ?`).bind(b.action === 'reject' ? 'rejected' : 'revoked', note, superAdmin.admin_id, id).run();
  } else return fail(env, 'الإجراء غلط', 400);
  await audit(env, { office_id: r.referrer_office_id, action: 'referral_' + b.action, entity: 'referral', entity_id: r.invitee_office_id, request, metadata: { by: superAdmin.admin_id, note } });
  return ok(env, { done: true });
}

export const superadminRoutes = [
  { method: 'GET',  path: '/api/superadmin/referrals', handler: saList },
  { method: 'PUT',  path: '/api/superadmin/referrals/settings', handler: saSettings },
  { method: 'POST', path: /^\/api\/superadmin\/referrals\/(\d+)\/decide$/, handler: saDecide },
];

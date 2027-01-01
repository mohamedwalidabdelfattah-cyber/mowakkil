// worker/routes/subscription.js
// API الاشتراكات

import { ok, fail } from '../lib/response.js';
import { safeJson } from '../lib/validation.js';
import {
  getSubscription,
  getFeatures,
  effectiveLimits,
  getUsage,
  getUsageDetails,
} from '../middleware/feature-gate.js';
import { AI_MONTHLY_LIMITS, getAiUsage } from '../lib/ai-quota.js';

export const publicRoutes = [
  { method: 'GET', path: '/api/subscription/plans', handler: getPlans },
];

export const routes = [
  { method: 'GET',  path: '/api/subscription/me',     handler: getMySubscription },
  { method: 'GET',  path: '/api/subscription/usage',  handler: getUsageEndpoint },
  { method: 'POST', path: '/api/subscription/change',  handler: changePlan, adminOnly: true },
];

async function getPlans({ env }) {
  // ✅ تم إضافة billing_type هنا
  const { results } = await env.DB.prepare(
    `SELECT plan, display_name, display_name_en, price_egp, price_sar, price_egp_year, price_sar_year, features, limits, sort_order, billing_type
     FROM plan_features WHERE is_active = 1 ORDER BY sort_order`
  ).all();

  return ok(env, (results || []).map(p => ({
    plan: p.plan,
    display_name: p.display_name,
    display_name_en: p.display_name_en,
    price_egp: p.price_egp,
    price_sar: p.price_sar ?? null, // السعر بالريال للمكاتب السعودية
    price_egp_year: p.price_egp_year ?? null, // الاشتراك السنوي (سعر 10 شهور)
    price_sar_year: p.price_sar_year ?? null,
    features: JSON.parse(p.features || '{}'),
    limits: { ...JSON.parse(p.limits || '{}'), ai_monthly: AI_MONTHLY_LIMITS[p.plan] ?? 0 },
    billing_type: p.billing_type || 'monthly', // ✅ الحقل الجديد
  })));
}

async function getMySubscription({ env, officeId }) {
  const sub = await getSubscription(env, officeId);
  if (!sub) {
    return fail(env, 'مفيش اشتراك — تواصل مع الدعم', 404);
  }

  const features = getFeatures(sub.plan);
  const limits = effectiveLimits(sub);

  // الحالة الحقيقية من المكتب (هي اللي بتقفل/تفتح): بيانات قديمة فيها اشتراك «نشط» لمكتب لسه في التجربة
  // الاستعلامات دي مش معتمدة على بعض → مع بعض بدل ورا بعض
  const [office, usage, ai] = await Promise.all([
    env.DB.prepare('SELECT status, trial_ends_at, suspended_reason FROM offices WHERE id = ?').bind(officeId).first(),
    getUsage(env, officeId),
    getAiUsage(env, officeId, sub),
  ]);
  const status = office?.status === 'trial' ? 'trial'
    : office?.status === 'suspended' ? (/التجربة|الاشتراك/.test(office.suspended_reason || '') ? 'expired' : 'suspended')
    : sub.status;
  const trialEnds = office?.trial_ends_at || sub.trial_ends_at;
  let daysRemaining = null;
  const targetDate = office?.status === 'trial' || /التجربة/.test(office?.suspended_reason || '') ? trialEnds : sub.expires_at;
  if (targetDate) {
    daysRemaining = Math.max(0, Math.ceil(
      (new Date(targetDate) - new Date()) / 86400000
    ));
  }

  return ok(env, {
    plan: sub.plan,
    status,
    office_status: office?.status || null,
    started_at: sub.started_at,
    trial_ends_at: status === 'active' ? null : trialEnds,
    expires_at: sub.expires_at,
    billing_period: sub.billing_period || null, // شهري / سنوي / مدى الحياة
    days_remaining: daysRemaining,
    features,
    limits: { ...limits, ai_monthly: ai.monthly_limit },
    usage,
    ai,
  });
}

async function getUsageEndpoint({ env, officeId }) {
  const details = await getUsageDetails(env, officeId);
  if (!details) {
    return fail(env, 'مفيش اشتراك', 404);
  }
  return ok(env, details);
}

async function changePlan({ request, env, officeId, authUser }) {
  const b = await safeJson(request);
  if (!b) return fail(env, 'JSON غلط', 400);

  const newPlan = b.plan;
  // ✅ تم إضافة الباقات الجديدة هنا
  const validPlans = ['starter', 'pro', 'plus', 'lifetime_basic', 'lifetime_pro'];
  if (!validPlans.includes(newPlan)) {
    return fail(env, 'الباقة غلط', 400);
  }

  // ✅ تم إضافة الباقات الجديدة هنا
  const paidPlans = ['starter', 'pro', 'plus', 'lifetime_basic', 'lifetime_pro'];
  if (paidPlans.includes(newPlan)) {
    return fail(env, 'للترقية، اذهب لصفحة الدفع', 403, {
      code: 'PAYMENT_REQUIRED',
      redirect: '/pay',
      plan: newPlan,
    });
  }

  const sub = await getSubscription(env, officeId);
  if (!sub) return fail(env, 'مفيش اشتراك', 404);

  await env.DB.prepare(
    `UPDATE subscriptions
     SET plan = 'free', status = 'active',
         updated_at = datetime('now')
     WHERE office_id = ?`
  ).bind(officeId).run();

  await env.DB.prepare(
    `INSERT INTO subscription_history
      (office_id, old_plan, new_plan, old_status, new_status, changed_by, reason)
     VALUES (?,?,?,?,?,?,?)`
  ).bind(
    officeId, sub.plan, 'free', sub.status, 'active',
    authUser.user_id, b.reason || 'إلغاء الاشتراك'
  ).run();

  return ok(env, { plan: 'free', status: 'active' });
}
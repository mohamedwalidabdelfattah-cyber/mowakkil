// worker/lib/referral.js — «ادعُ واكسب»: الإعدادات (من لوحة الإدارة)، ربط التسجيل بالدعوة، والمكافأة بعد أول دفع.
// مقفول افتراضياً: لحد ما المالك يفعّله من اللوحة، مفيش أي تغيير في التسجيل أو الاشتراكات.
import { audit } from './audit.js';
import { grantDays } from '../services/subscription-control.js';

export const REFERRAL_KEY = 'referral';
export const DEFAULT_REFERRAL = {
  enabled: false,
  inviter_days: 30,        // اللي بيتضاف لصاحب الدعوة
  trigger: 'paid',         // paid = بعد أول اشتراك مدفوع للمكتب الجديد (signup = أول ما يسجّل)
  invitee_trial_days: 30,  // تجربة المكتب الجديد (بدل 15)
  yearly_cap_days: 365,    // أقصى مكافآت لصاحب الدعوة في 12 شهر
};
const BASE_TRIAL_DAYS = 15;

const int = (v, min, max, d) => { const n = Math.round(Number(v)); return Number.isFinite(n) && n >= min && n <= max ? n : d; };
export function sanitizeReferral(i) {
  const x = i && typeof i === 'object' ? i : {};
  return {
    enabled: x.enabled === true,
    inviter_days: int(x.inviter_days, 1, 365, DEFAULT_REFERRAL.inviter_days),
    trigger: x.trigger === 'signup' ? 'signup' : 'paid',
    invitee_trial_days: int(x.invitee_trial_days, BASE_TRIAL_DAYS, 90, DEFAULT_REFERRAL.invitee_trial_days),
    yearly_cap_days: int(x.yearly_cap_days, 0, 3650, DEFAULT_REFERRAL.yearly_cap_days),
  };
}
export async function loadReferral(env) {
  try {
    const row = await env.DB.prepare('SELECT value FROM platform_settings WHERE key = ?').bind(REFERRAL_KEY).first();
    return sanitizeReferral(row ? JSON.parse(row.value) : null);
  } catch { return sanitizeReferral(null); }
}

// كود من غير حروف بتتلخبط
const CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const cleanCode = c => String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12);
export async function officeCode(env, officeId) {
  const r = await env.DB.prepare('SELECT referral_code FROM offices WHERE id = ?').bind(officeId).first();
  if (r?.referral_code) return r.referral_code;
  for (let i = 0; i < 5; i++) {
    const code = [...crypto.getRandomValues(new Uint8Array(7))].map(b => CHARS[b % CHARS.length]).join('');
    try {
      const u = await env.DB.prepare('UPDATE offices SET referral_code = ? WHERE id = ? AND referral_code IS NULL').bind(code, officeId).run();
      if (u.meta?.changes) return code;
      const again = await env.DB.prepare('SELECT referral_code FROM offices WHERE id = ?').bind(officeId).first();
      if (again?.referral_code) return again.referral_code;
    } catch { /* كود متكرر — نجرّب تاني */ }
  }
  throw new Error('مش قادر أعمل كود دعوة — جرّب تاني');
}

/** قبل التسجيل: لو فيه كود صالح والبرنامج شغال → { referrerId, trialDays } */
export async function resolveReferral(env, code) {
  const c = cleanCode(code);
  if (c.length < 5) return null;
  const cfg = await loadReferral(env);
  if (!cfg.enabled) return null;
  const o = await env.DB.prepare(`SELECT id FROM offices WHERE referral_code = ? AND status != 'deleted'`).bind(c).first();
  if (!o) return null;
  return { referrerId: o.id, trialDays: Math.max(BASE_TRIAL_DAYS, cfg.invitee_trial_days), cfg };
}

/** بعد التسجيل: نسجّل الدعوة، ونعلّم أي حاجة مريبة للمراجعة (نفس الجهاز/الشبكة اللي صاحب الدعوة بيدخل منها) */
export async function recordReferral(env, { referrerId, inviteeOfficeId, ip, trialDays, cfg }) {
  let status = 'signed', note = null;
  if (ip && ip !== 'unknown') {
    const same = await env.DB.prepare(
      `SELECT 1 AS x FROM audit_log WHERE office_id = ? AND ip = ? AND created_at > datetime('now', '-60 days') LIMIT 1`
    ).bind(referrerId, ip).first().catch(() => null);
    if (same) { status = 'review'; note = 'التسجيل من نفس الشبكة اللي صاحب الدعوة بيدخل منها — محتاج مراجعة'; }
  }
  await env.DB.prepare(
    `INSERT OR IGNORE INTO referrals (referrer_office_id, invitee_office_id, status, note, invitee_bonus_days) VALUES (?,?,?,?,?)`
  ).bind(referrerId, inviteeOfficeId, status, note, Math.max(0, trialDays - BASE_TRIAL_DAYS)).run();
  await audit(env, { office_id: referrerId, action: 'referral_signup', entity: 'referral', entity_id: inviteeOfficeId, metadata: status === 'review' ? { review: true } : null });
  if (cfg.trigger === 'signup' && status === 'signed') await rewardReferral(env, inviteeOfficeId, { cfg });
}

/** بعد أول دفع للمكتب الجديد (من activatePlan) */
export async function referralOnPaid(env, inviteeOfficeId) {
  const r = await env.DB.prepare(`SELECT id, status FROM referrals WHERE invitee_office_id = ?`).bind(inviteeOfficeId).first();
  if (!r) return null;
  await env.DB.prepare(`UPDATE referrals SET paid_at = COALESCE(paid_at, datetime('now')) WHERE id = ?`).bind(r.id).run();
  if (r.status !== 'signed') return null; // review = مستنية المالك، والباقي اتعالج
  return rewardReferral(env, inviteeOfficeId, {});
}

/** المكافأة لصاحب الدعوة (مرة واحدة بس لكل مكتب جديد، وبحد أقصى في السنة) */
export async function rewardReferral(env, inviteeOfficeId, { cfg = null, by = null } = {}) {
  cfg = cfg || await loadReferral(env);
  const r = await env.DB.prepare(`SELECT * FROM referrals WHERE invitee_office_id = ?`).bind(inviteeOfficeId).first();
  if (!r || !['signed', 'review'].includes(r.status)) return null;
  const used = await env.DB.prepare(
    `SELECT COALESCE(SUM(reward_days), 0) AS d FROM referrals WHERE referrer_office_id = ? AND status = 'rewarded' AND rewarded_at > datetime('now', '-365 days')`
  ).bind(r.referrer_office_id).first();
  const days = Math.min(cfg.inviter_days, Math.max(0, cfg.yearly_cap_days - (used?.d || 0)));
  // نحجز السجل الأول (عشان طلبين مع بعض ما يدّوش مكافأتين)
  const claim = await env.DB.prepare(
    `UPDATE referrals SET status = ?, reward_days = ?, rewarded_at = datetime('now'), decided_by = ? WHERE id = ? AND status IN ('signed', 'review')`
  ).bind(days > 0 ? 'rewarded' : 'capped', days, by, r.id).run();
  if (!claim.meta?.changes || days <= 0) return null;
  const name = await env.DB.prepare('SELECT COALESCE(name_ar, name) AS n FROM offices WHERE id = ?').bind(inviteeOfficeId).first();
  const res = await grantDays(env, {
    officeId: r.referrer_office_id, days, by,
    reason: `مكافأة «ادعُ واكسب»: ${name?.n || 'مكتب جديد'}`,
    title: `🎁 كسبت ${days} يوم مجاناً`,
    body: `شكراً إنك عزمت «${name?.n || 'مكتب جديد'}» على مُوكِّل. اتضافلك ${days} يوم.`,
  });
  await audit(env, { office_id: r.referrer_office_id, action: 'referral_reward', entity: 'referral', entity_id: inviteeOfficeId, metadata: { days, lifetime: res?.lifetime || undefined } });
  return { days };
}

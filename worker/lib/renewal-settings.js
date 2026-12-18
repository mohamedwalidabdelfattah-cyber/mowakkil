// worker/lib/renewal-settings.js — إعدادات تنبيهات التجديد (المالك بيتحكم فيها من لوحة الإدارة، جدول platform_settings)
export const NOTIFY_KEY = 'notify_settings';
export const STEP_IDS = ['p3', 'p1', 'p0', 'pm3', 'pm7', 'pm14', 'pm30', 't3', 't1', 't0', 'tm2', 'tm5', 'tm10'];
const PAID_DAYS = [7, 3, 1], TRIAL_DAYS = [3, 1];   // يوم الانتهاء (0) ثابت — القفل التلقائي بيعتمد عليه

export const DEFAULT_NOTIFY = {
  customer: { enabled: true, paid_days: [...PAID_DAYS], trial_days: [...TRIAL_DAYS] },
  team: { enabled: true, steps: Object.fromEntries(STEP_IDS.map(i => [i, true])), push: true, push_hour: 9 },
  owner_summary: true,
};

const days = (v, allowed, dflt) => Array.isArray(v) ? allowed.filter(d => v.map(Number).includes(d)) : dflt;
const bool = (v, d) => typeof v === 'boolean' ? v : d;

export function sanitizeNotify(input) {
  const i = input && typeof input === 'object' ? input : {};
  const c = i.customer || {}, t = i.team || {};
  const hour = Math.round(Number(t.push_hour));
  return {
    customer: { enabled: bool(c.enabled, true), paid_days: days(c.paid_days, PAID_DAYS, [...PAID_DAYS]), trial_days: days(c.trial_days, TRIAL_DAYS, [...TRIAL_DAYS]) },
    team: {
      enabled: bool(t.enabled, true),
      steps: Object.fromEntries(STEP_IDS.map(id => [id, bool(t.steps?.[id], true)])),
      push: bool(t.push, true),
      push_hour: Number.isFinite(hour) && hour >= 7 && hour <= 20 ? hour : 9,
    },
    owner_summary: bool(i.owner_summary, true),
  };
}

export async function loadNotifySettings(env) {
  try {
    const row = await env.DB.prepare('SELECT value FROM platform_settings WHERE key = ?').bind(NOTIFY_KEY).first();
    return sanitizeNotify(row ? JSON.parse(row.value) : null);
  } catch { return sanitizeNotify(null); }
}

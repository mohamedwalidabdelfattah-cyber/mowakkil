// worker/lib/renewal-settings.js — إعدادات تنبيهات التجديد (المالك بيتحكم فيها من لوحة الإدارة، جدول platform_settings)
export const NOTIFY_KEY = 'notify_settings';
export const STEP_IDS = ['p3', 'p1', 'p0', 'pm3', 'pm7', 'pm14', 'pm30', 't3', 't1', 't0', 'tm2', 'tm5', 'tm10'];
const PAID_DAYS = [7, 3, 1], TRIAL_DAYS = [3, 1];   // يوم الانتهاء (0) ثابت — القفل التلقائي بيعتمد عليه

// رسايل العميل التلقائية: النص الأصلي، والمالك يقدر يغيّره من لوحة الإدارة. {المكتب} و{التاريخ} بيتملوا وقت الإرسال.
export const CUSTOMER_MESSAGES = {
  t3: { when: 'التجربة: قبل ما تخلص بـ3 أيام', title: '⏳ فاضل 3 أيام على نهاية التجربة', body: 'عشان شغلك ما يقفش، اختار باقتك وجدّد من صفحة «الاشتراك». كل بياناتك محفوظة زي ما هي.' },
  t1: { when: 'التجربة: قبل ما تخلص بيوم', title: '⏰ التجربة المجانية بتخلص بكرة', body: 'جدّد النهارده من صفحة «الاشتراك» عشان تكمّل من غير ما يقف شغلك. لو محتاج مساعدة كلّمنا واتساب.' },
  t0: { when: 'التجربة: يوم ما تخلص', title: '🔒 انتهت الفترة التجريبية', body: 'بياناتك كلها محفوظة. فعّل اشتراكك من صفحة «الاشتراك» وكمّل شغلك على طول.' },
  p7: { when: 'الاشتراك: قبل ما يخلص بأسبوع', title: '💎 اشتراكك بيخلص بعد أسبوع', body: 'جدّد من صفحة «الاشتراك» عشان شغلك يفضل ماشي من غير توقف.' },
  p3: { when: 'الاشتراك: قبل ما يخلص بـ3 أيام', title: '⏳ فاضل 3 أيام على نهاية اشتراكك', body: 'جدّد من صفحة «الاشتراك» — التجديد بيبدأ من آخر يوم في اشتراكك الحالي، مش بتخسر أيام.' },
  p1: { when: 'الاشتراك: قبل ما يخلص بيوم', title: '⏰ اشتراكك بيخلص بكرة', body: 'جدّد النهارده عشان شغلك ما يقفش.' },
  p0: { when: 'الاشتراك: يوم ما يخلص', title: '⚠️ انتهى اشتراكك — جدّد خلال 3 أيام', body: 'بياناتك محفوظة. جدّد من صفحة «الاشتراك» خلال 3 أيام عشان الحساب ما يتقفلش.' },
  plock: { when: 'الاشتراك: لما الحساب يتقفل', title: '🔒 الحساب اتقفل لحد التجديد', body: 'اشتراكك خلص ومتجدّدش. بياناتك كلها محفوظة — جدّد من صفحة «الاشتراك» والحساب يفتح على طول بعد مراجعة التحويل.' },
};

// اللي المالك غيّره بس (الفاضي أو المطابق للأصلي بيرجع للأصلي)
function cleanMessages(m) {
  const out = {};
  for (const [id, d] of Object.entries(CUSTOMER_MESSAGES)) {
    const title = String(m?.[id]?.title || '').trim().slice(0, 100), body = String(m?.[id]?.body || '').trim().slice(0, 600);
    const t = title && title !== d.title ? title : '', b = body && body !== d.body ? body : '';
    if (t || b) out[id] = { title: t, body: b };
  }
  return out;
}

// المفتاح بيظهر بس لو فيه تعديل
const messagesField = (m) => { const out = cleanMessages(m); return Object.keys(out).length ? { messages: out } : {}; };

export function customerMessage(settings, id, vars = {}) {
  const d = CUSTOMER_MESSAGES[id], own = settings?.customer?.messages?.[id];
  const fill = (s) => s.replaceAll('{المكتب}', vars.office || '').replaceAll('{التاريخ}', vars.date || '');
  return { title: fill(own?.title || d.title), body: fill(own?.body || d.body) };
}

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
    customer: { enabled: bool(c.enabled, true), paid_days: days(c.paid_days, PAID_DAYS, [...PAID_DAYS]), trial_days: days(c.trial_days, TRIAL_DAYS, [...TRIAL_DAYS]), ...messagesField(c.messages) },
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

// worker/services/subscription-control.js
// التحكم في اشتراكات المكاتب من مكان واحد (السوبر أدمن + قبول طلبات الدفع + الـ cron):
//   - حالة كل مكتب محسوبة من offices (هي اللي بتقفل/تفتح التطبيق) + subscriptions (الباقة وتاريخ نهايتها)
//   - تفعيل باقة / مد التجربة / تحديد تاريخ النهاية / إيقاف / تشغيل — كل إجراء بيتسجل ويوصل للعميل إشعار
//   - تذكيرات قبل نهاية التجربة والاشتراك (للعميل) + ملخص يومي لصاحب النظام
//
// ملحوظة عن البيانات القديمة: زرار «تغيير الباقة» القديم كان بيحط subscriptions.status = 'active' من غير
// ما يغيّر حالة المكتب، فمكاتب كتير في التجربة مكتوب لها «متقدمة نشط». عشان كده الحالة الحقيقية من offices.status.

import { referralOnPaid } from '../lib/referral.js';
import { createNotification } from '../routes/notifications.js';
import { alertOwner } from '../lib/monitor.js';

const DAY = 86400000;
export const PLAN_LABELS = {
  free: 'المجانية', starter: 'الأساسية', pro: 'الاحترافية', plus: 'المتقدمة',
  lifetime_basic: 'التأسيس (مدى الحياة)', lifetime_pro: 'المكتب المتكامل (مدى الحياة)',
};
export const VALID_PLANS = Object.keys(PLAN_LABELS);
export const isLifetime = (plan) => /^lifetime_/.test(String(plan || ''));
// فترة سماح بعد نهاية الاشتراك المدفوع قبل ما المكتب يتقفل (لو القفل مفعّل — ENFORCE_PAID_EXPIRY)
export const PAID_GRACE_DAYS = 3;

const ms = (d) => { const t = d ? new Date(d).getTime() : NaN; return Number.isFinite(t) ? t : null; };
const iso = (t) => new Date(t).toISOString();
// «يوم 9 يناير 2027» بتوقيت القاهرة
export function arDate(d) {
  try { return new Intl.DateTimeFormat('ar-EG', { timeZone: 'Africa/Cairo', day: 'numeric', month: 'long', year: 'numeric', numberingSystem: 'latn' }).format(new Date(d)); }
  catch { return String(d).slice(0, 10); }
}

/**
 * حالة المكتب (للعرض والفلترة):
 *  trial · trial_ending (7 أيام أو أقل) · trial_expired · paid · paid_ending · paid_expired · lifetime · suspended
 * blocked = التطبيق مقفول عنده دلوقتي فعلاً (السيرفر بيرجّع 402)
 */
export function officeState(r, now = Date.now()) {
  const reason = r.suspended_reason || '';
  if (r.office_status === 'suspended') {
    if (/التجربة/.test(reason)) return { key: 'trial_expired', end: r.trial_ends_at, blocked: true };
    if (/الاشتراك/.test(reason)) return { key: 'paid_expired', end: r.expires_at, blocked: true };
    return { key: 'suspended', end: null, blocked: true };
  }
  if (r.office_status === 'trial') {
    const t = ms(r.trial_ends_at);
    if (t === null || t < now) return { key: 'trial_expired', end: r.trial_ends_at, blocked: true };
    return { key: t - now <= 7 * DAY ? 'trial_ending' : 'trial', end: r.trial_ends_at, blocked: false, days: Math.ceil((t - now) / DAY) };
  }
  // active
  if (isLifetime(r.plan)) return { key: 'lifetime', end: null, blocked: false };
  const e = ms(r.expires_at);
  if (e === null) return { key: 'paid', end: null, blocked: false };
  if (e < now) return { key: 'paid_expired', end: r.expires_at, blocked: false, days: -Math.floor((now - e) / DAY) };
  return { key: e - now <= 7 * DAY ? 'paid_ending' : 'paid', end: r.expires_at, blocked: false, days: Math.ceil((e - now) / DAY) };
}

export const STATE_LABELS = {
  trial: '🎁 تجربة شغالة', trial_ending: '⏳ التجربة بتخلص', trial_expired: '🔒 التجربة خلصت',
  paid: '✅ مشترك', paid_ending: '💎 الاشتراك بيخلص قريب', paid_expired: '⚠️ الاشتراك خلص',
  lifetime: '♾️ مدى الحياة', suspended: '⛔ موقوف',
};
// حقول حالة الاشتراك اللي بتظهر في كل التابات (المكاتب / العملاء / الشغل / المتابعة) — نفس الحساب في كل مكان
// r محتاج: office_status, trial_ends_at (من offices), suspended_reason, plan, expires_at
export function stateFields(r, now = Date.now()) {
  const st = officeState(r, now);
  return {
    sub_state: st.key, sub_state_label: STATE_LABELS[st.key] || st.key,
    sub_end: st.end || null, sub_days: st.days ?? null, plan_label: PLAN_LABELS[r.plan] || r.plan || '—',
  };
}

async function load(env, officeId) {
  return env.DB.prepare(
    `SELECT o.id, o.name, o.name_ar, o.status AS office_status, o.trial_ends_at, o.suspended_reason,
            s.id AS sub_id, s.plan, s.status AS sub_status, s.expires_at, s.trial_ends_at AS sub_trial_ends_at
     FROM offices o LEFT JOIN subscriptions s ON s.office_id = o.id WHERE o.id = ?`
  ).bind(officeId).first();
}

async function history(env, officeId, before, after, by, reason) {
  try {
    await env.DB.prepare(
      `INSERT INTO subscription_history (office_id, old_plan, new_plan, old_status, new_status, changed_by, reason)
       VALUES (?,?,?,?,?,?,?)`
    ).bind(officeId, before?.plan || null, after.plan || before?.plan || 'none',
      before?.office_status || null, after.status, by || null, String(reason || '').slice(0, 300)).run();
  } catch (e) { console.warn('subscription_history failed', e.message); }
}

// إشعار لمالك المكتب (جوه التطبيق + على أجهزته بالـ Web Push)
export async function notifyOffice(env, officeId, { title, body, type = 'subscription_update', priority = 'high' }) {
  return createNotification(env, {
    officeId, type, title, body, link: '#subscription', icon: '💎', priority,
    referenceType: 'subscription', referenceId: officeId,
  });
}

/**
 * تفعيل باقة مدفوعة.
 * التاريخ: days من (النهارده أو نهاية الاشتراك المدفوع الحالي لو لسه شغال — الأبعد)، أو until (تاريخ محدد).
 * الباقات مدى الحياة: من غير تاريخ نهاية.
 */
export async function activatePlan(env, { officeId, plan, days = 30, until = null, period = null, by = null, reason = '', payment = null, notify = true }) {
  if (!VALID_PLANS.includes(plan) || plan === 'free') throw new Error('الباقة غلط');
  const cur = await load(env, officeId);
  if (!cur) throw new Error('المكتب مش موجود');
  const now = Date.now();
  let expiresAt = null;
  if (!isLifetime(plan)) {
    if (until) {
      const u = ms(String(until).length <= 10 ? until + 'T21:59:59.000Z' : until); // آخر اليوم بتوقيت القاهرة
      if (u === null || u < now) throw new Error('تاريخ النهاية لازم يكون بعد النهارده');
      expiresAt = iso(u);
    } else {
      const n = Math.round(Number(days));
      if (!(n >= 1 && n <= 3660)) throw new Error('عدد الأيام غلط');
      const paidEnd = cur.office_status === 'active' && !isLifetime(cur.plan) ? ms(cur.expires_at) : null;
      const base = Math.max(now, paidEnd || 0);
      expiresAt = iso(base + n * DAY);
    }
  }
  // مدة الاشتراك (للإيراد الشهري): مدى الحياة، أو اللي اتبعت، أو من عدد الأيام (300 يوم أو أكتر = سنوي)
  const spanDays = expiresAt ? (until ? (ms(expiresAt) - now) / DAY : Math.round(Number(days))) : null;
  const billingPeriod = isLifetime(plan) ? 'lifetime'
    : (period === 'yearly' || period === 'monthly') ? period
    : (spanDays >= 300 ? 'yearly' : 'monthly');
  if (cur.sub_id) {
    await env.DB.prepare(
      `UPDATE subscriptions SET plan = ?, status = 'active', expires_at = ?, trial_ends_at = NULL, billing_period = ?,
         amount_paid = amount_paid + ?, payment_method = COALESCE(?, payment_method), payment_ref = COALESCE(?, payment_ref),
         updated_at = datetime('now')
       WHERE office_id = ?`
    ).bind(plan, expiresAt, billingPeriod, Number(payment?.amount) || 0, payment?.method || null, payment?.ref || null, officeId).run();
  } else {
    await env.DB.prepare(
      `INSERT INTO subscriptions (office_id, plan, status, expires_at, billing_period, amount_paid, payment_method, payment_ref)
       VALUES (?,?,'active',?,?,?,?,?)`
    ).bind(officeId, plan, expiresAt, billingPeriod, Number(payment?.amount) || 0, payment?.method || null, payment?.ref || null).run();
  }
  // المكتب نفسه: شغال، ومن غير تاريخ تجربة (التجربة خلصت بالاشتراك) — ده اللي كان بيفضل ظاهر بعد التفعيل
  await env.DB.prepare(
    `UPDATE offices SET status = 'active', suspended_reason = NULL, trial_ends_at = NULL,
       last_trial_warning_at = NULL, last_expired_notice_at = NULL WHERE id = ?`
  ).bind(officeId).run();
  await history(env, officeId, cur, { plan, status: 'active' }, by,
    reason || `تفعيل ${PLAN_LABELS[plan]}${expiresAt ? ' لحد ' + expiresAt.slice(0, 10) : ' (مدى الحياة)'}`);
  if (notify) {
    await notifyOffice(env, officeId, {
      title: `✅ اتفعّل اشتراكك — الباقة ${PLAN_LABELS[plan]}`,
      body: expiresAt ? `شكراً لثقتك في مُوكِّل 🙏 اشتراكك شغال لحد ${arDate(expiresAt)}.` : 'شكراً لثقتك في مُوكِّل 🙏 اشتراكك مدى الحياة.',
    });
  }
  // «ادعُ واكسب»: أول دفع حقيقي للمكتب ده → مكافأة اللي عزمه (لو فيه). أي غلط هنا ما يوقفش التفعيل
  if (Number(payment?.amount) > 0) {
    try { await referralOnPaid(env, officeId); }
    catch (e) { console.error('referral reward failed', e?.message); }
  }
  return { plan, expires_at: expiresAt, lifetime: isLifetime(plan), billing_period: billingPeriod };
}

/** مد التجربة N يوم (من نهايتها لو لسه شغالة، أو من النهارده لو خلصت) — وبيفك القفل */
export async function extendTrial(env, { officeId, days, by = null, reason = '', notify = true }) {
  const n = Math.round(Number(days));
  if (!(n >= 1 && n <= 365)) throw new Error('عدد الأيام غلط');
  const cur = await load(env, officeId);
  if (!cur) throw new Error('المكتب مش موجود');
  if (cur.office_status === 'active') throw new Error('المكتب مشترك فعلاً — استخدم «تحديد تاريخ النهاية» أو «تفعيل باقة»');
  const end = iso(Math.max(Date.now(), ms(cur.trial_ends_at) || 0) + n * DAY);
  await env.DB.prepare(`UPDATE offices SET status = 'trial', trial_ends_at = ?, suspended_reason = NULL, last_expired_notice_at = NULL WHERE id = ?`).bind(end, officeId).run();
  await env.DB.prepare(`UPDATE subscriptions SET status = 'trial', trial_ends_at = ?, updated_at = datetime('now') WHERE office_id = ?`).bind(end, officeId).run();
  await history(env, officeId, cur, { status: 'trial' }, by, reason || `مد التجربة ${n} يوم لحد ${end.slice(0, 10)}`);
  if (notify) {
    await notifyOffice(env, officeId, {
      title: `🎁 التجربة اتمدّت ${n} يوم`,
      body: `تقدر تكمّل استخدام مُوكِّل ببلاش لحد ${arDate(end)}.`,
    });
  }
  return { trial_ends_at: end };
}

/** أيام هدية (مكافأة «ادعُ واكسب»): بتتضاف لآخر الاشتراك المدفوع، أو للتجربة لو مش مشترك. مدى الحياة: مفيش حاجة تتضاف */
export async function grantDays(env, { officeId, days, by = null, reason = '', title = null, body = null }) {
  const n = Math.round(Number(days));
  if (!(n >= 1 && n <= 365)) throw new Error('عدد الأيام غلط');
  const cur = await load(env, officeId);
  if (!cur) throw new Error('المكتب مش موجود');
  if (cur.office_status === 'active') {
    if (isLifetime(cur.plan)) return { lifetime: true };
    const end = iso(Math.max(Date.now(), ms(cur.expires_at) || 0) + n * DAY);
    await env.DB.prepare(`UPDATE subscriptions SET expires_at = ?, updated_at = datetime('now') WHERE office_id = ?`).bind(end, officeId).run();
    await history(env, officeId, cur, { status: 'active' }, by, reason || `هدية ${n} يوم لحد ${end.slice(0, 10)}`);
    await notifyOffice(env, officeId, { title: title || `🎁 اتضافلك ${n} يوم`, body: (body ? body + ' ' : '') + `اشتراكك شغال لحد ${arDate(end)}.` });
    return { end, kind: 'paid' };
  }
  const r = await extendTrial(env, { officeId, days: n, by, reason, notify: false });
  await notifyOffice(env, officeId, { title: title || `🎁 اتضافلك ${n} يوم`, body: (body ? body + ' ' : '') + `تقدر تستخدم مُوكِّل لحد ${arDate(r.trial_ends_at)}.` });
  return { end: r.trial_ends_at, kind: 'trial' };
}

/** تحديد تاريخ النهاية (تجربة أو اشتراك حسب حالة المكتب) */
export async function setEndDate(env, { officeId, date, by = null, reason = '', notify = true }) {
  const t = ms(String(date || '').length <= 10 ? date + 'T21:59:59.000Z' : date);
  if (t === null || t < Date.now()) throw new Error('التاريخ لازم يكون بعد النهارده');
  const cur = await load(env, officeId);
  if (!cur) throw new Error('المكتب مش موجود');
  const end = iso(t);
  const paid = cur.office_status === 'active' || (cur.office_status === 'suspended' && /الاشتراك/.test(cur.suspended_reason || ''));
  if (paid) {
    if (isLifetime(cur.plan)) throw new Error('الباقة مدى الحياة — ملهاش تاريخ نهاية');
    await env.DB.prepare(`UPDATE subscriptions SET status = 'active', expires_at = ?, updated_at = datetime('now') WHERE office_id = ?`).bind(end, officeId).run();
    await env.DB.prepare(`UPDATE offices SET status = 'active', suspended_reason = NULL, last_expired_notice_at = NULL WHERE id = ?`).bind(officeId).run();
  } else {
    await env.DB.prepare(`UPDATE offices SET status = 'trial', trial_ends_at = ?, suspended_reason = NULL, last_expired_notice_at = NULL WHERE id = ?`).bind(end, officeId).run();
    await env.DB.prepare(`UPDATE subscriptions SET status = 'trial', trial_ends_at = ?, updated_at = datetime('now') WHERE office_id = ?`).bind(end, officeId).run();
  }
  await history(env, officeId, cur, { status: paid ? 'active' : 'trial' }, by, reason || `تاريخ النهاية ${end.slice(0, 10)}`);
  if (notify) {
    await notifyOffice(env, officeId, {
      title: paid ? '📅 تاريخ اشتراكك اتحدّث' : '📅 تاريخ التجربة اتحدّث',
      body: `${paid ? 'اشتراكك' : 'التجربة'} شغال${paid ? '' : 'ة'} لحد ${arDate(end)}.`,
    });
  }
  return { end, kind: paid ? 'paid' : 'trial' };
}

export async function suspendOffice(env, { officeId, reason = '', by = null }) {
  const cur = await load(env, officeId);
  if (!cur) throw new Error('المكتب مش موجود');
  if (Number(officeId) === 1) throw new Error('مينفعش توقف المكتب الأساسي');
  const why = String(reason || '').trim().slice(0, 200) || 'موقوف من الإدارة';
  await env.DB.prepare(`UPDATE offices SET status = 'suspended', suspended_reason = ? WHERE id = ?`).bind(why, officeId).run();
  await history(env, officeId, cur, { status: 'suspended' }, by, `إيقاف: ${why}`);
  return { suspended: true };
}

/** تشغيل تاني: لو ليه اشتراك مدفوع شغال/مدى الحياة → نشط، لو تجربته لسه → تجربة، غير كده لازم تفعيل أو مد */
export async function resumeOffice(env, { officeId, by = null }) {
  const cur = await load(env, officeId);
  if (!cur) throw new Error('المكتب مش موجود');
  const now = Date.now();
  let status = null;
  if (isLifetime(cur.plan) && cur.sub_status === 'active' && !/التجربة/.test(cur.suspended_reason || '')) status = 'active';
  else if ((ms(cur.expires_at) || 0) > now && cur.sub_status === 'active' && !/التجربة/.test(cur.suspended_reason || '')) status = 'active';
  else if ((ms(cur.trial_ends_at) || 0) > now) status = 'trial';
  if (!status) throw new Error('مفيش اشتراك أو تجربة شغالة — اختار «تفعيل باقة» أو «مد التجربة»');
  await env.DB.prepare(`UPDATE offices SET status = ?, suspended_reason = NULL WHERE id = ?`).bind(status, officeId).run();
  await history(env, officeId, cur, { status }, by, 'تشغيل تاني');
  await notifyOffice(env, officeId, { title: '✅ حسابك اشتغل تاني', body: 'تقدر تكمّل شغلك على مُوكِّل عادي.' });
  return { status };
}

// ============================================================
// الـ cron اليومي: تذكيرات العميل + قفل الاشتراك المنتهي (لو مفعّل) + ملخص لصاحب النظام
// جدول المكاتب صغير (مئات) — قراءة واحدة ليه كله في اليوم، وبعدها استعلام بالـ office_id بس
// ============================================================
const STAGES = { trial: [{ left: 3 }, { left: 1 }, { left: 0 }], paid: [{ left: 7 }, { left: 3 }, { left: 1 }, { left: 0 }] };

function stageFor(kind, daysLeft) {
  // أقرب مرحلة وصلنالها (left >= daysLeft) — مرة واحدة لكل مرحلة
  const list = STAGES[kind];
  let hit = null;
  for (const s of list) if (daysLeft <= s.left) hit = s;
  return hit;
}

export async function runSubscriptionJobs(env, { now = Date.now() } = {}) {
  const out = { reminders: 0, suspended: 0 };
  const { loadNotifySettings, customerMessage } = await import('../lib/renewal-settings.js');
  const NS = await loadNotifySettings(env); // إعدادات المالك: أي تنبيهات العميل مفعّلة
  const { results } = await env.DB.prepare(
    `SELECT o.id, o.name, o.name_ar, o.status AS office_status, o.trial_ends_at, o.suspended_reason, o.last_trial_warning_at, o.last_expired_notice_at,
            s.plan, s.status AS sub_status, s.expires_at
     FROM offices o LEFT JOIN subscriptions s ON s.office_id = o.id`
  ).all();
  const enforce = String(env.ENFORCE_PAID_EXPIRY || '') === '1';
  const summary = { trialEnding: [], trialEnded: [], paidEnding: [], paidEnded: [] };

  for (const r of results || []) {
    const name = r.name_ar || r.name || '#' + r.id;
    let kind = null, end = null;
    const why = r.suspended_reason || '';
    // المقفول بسبب نهاية التجربة/الاشتراك بياخد رسالة «انتهت» — الموقوف من الإدارة لأ
    const trialish = r.office_status === 'trial' || (r.office_status === 'suspended' && /التجربة/.test(why));
    const paidish = r.office_status === 'active' || (r.office_status === 'suspended' && /الاشتراك/.test(why));
    if (trialish && r.trial_ends_at) { kind = 'trial'; end = ms(r.trial_ends_at); }
    else if (paidish && !isLifetime(r.plan) && r.expires_at) { kind = 'paid'; end = ms(r.expires_at); }
    if (!kind || end === null) continue;
    const daysLeft = Math.ceil((end - now) / DAY);
    if (daysLeft > 7) continue;

    if (kind === 'trial') (daysLeft <= 0 ? (daysLeft > -2 && summary.trialEnded.push(name)) : daysLeft <= 3 && summary.trialEnding.push(`${name} (${daysLeft} يوم)`));
    else (daysLeft <= 0 ? summary.paidEnded.push(name) : summary.paidEnding.push(`${name} (${daysLeft} يوم)`));

    const stage0 = stageFor(kind, daysLeft);
    // يوم الانتهاء (0) ثابت لأن القفل التلقائي بيعتمد عليه (لو التنبيهات مقفولة بيتسجّل من غير ما يتبعت)
    const allowed = stage0 && (stage0.left === 0 || (NS.customer.enabled && (kind === 'paid' ? NS.customer.paid_days : NS.customer.trial_days).includes(stage0.left)));
    const stage = allowed ? stage0 : null;
    const silent = !!stage && !NS.customer.enabled;
    // الاشتراك المدفوع اللي خلص بياخد تنبيه «جدّد خلال 3 أيام» حتى لو خلص من زمان (قبل ما يتقفل لازم يكون اتنبّه)
    const paidLapsed = kind === 'paid' && r.office_status === 'active' && daysLeft <= 0;
    if (stage && (daysLeft >= -2 || paidLapsed) && !(kind === 'paid' && r.office_status !== 'active')) {
      // مرة واحدة لكل مرحلة لكل تاريخ نهاية (لو التاريخ اتغيّر، التذكير بيتبعت تاني على التاريخ الجديد)
      // آخر مرحلة اتبعتت محفوظة في offices.last_trial_warning_at (من غير قراءة زيادة)
      const key = `${kind}:${stage.left}:${new Date(end).toISOString().slice(0, 10)}`;
      if (r.last_trial_warning_at !== key) {
        if (!silent) await notifyOffice(env, r.id, { type: 'subscription_reminder', ...customerMessage(NS, kind[0] + stage.left, { office: name, date: arDate(end) }), priority: stage.left <= 1 ? 'high' : 'normal' });
        // وقت تنبيه «انتهى» محفوظ في last_expired_notice_at: القفل بيستنى فترة السماح من بعده
        const noticeAt = stage.left === 0 && kind === 'paid' ? iso(now) : null;
        await env.DB.prepare('UPDATE offices SET last_trial_warning_at = ?, last_expired_notice_at = COALESCE(?, last_expired_notice_at) WHERE id = ?').bind(key, noticeAt, r.id).run();
        if (noticeAt) r.last_expired_notice_at = noticeAt;
        out.reminders++;
      }
    }

    // الاشتراك المدفوع خلص + اتبعتله تنبيه من 3 أيام أو أكتر ولسه مجدّدش → يتقفل (لو القفل مفعّل)
    const noticed = ms(r.last_expired_notice_at);
    if (paidLapsed && enforce && end + PAID_GRACE_DAYS * DAY < now && noticed !== null && now - noticed >= PAID_GRACE_DAYS * DAY - 3600e3) {
      await env.DB.prepare(`UPDATE offices SET status = 'suspended', suspended_reason = 'انتهى الاشتراك' WHERE id = ? AND status = 'active'`).bind(r.id).run();
      await history(env, r.id, r, { status: 'suspended' }, null, 'انتهى الاشتراك (تلقائي)');
      await notifyOffice(env, r.id, customerMessage(NS, 'plock', { office: name, date: arDate(end) }));
      summary.locked = (summary.locked || []).concat(name);
      out.suspended++;
    }
  }

  // مهام التجديد للفريق (واتساب/مكالمة) قبل النهاية وبعدها — في «شغلي»
  try { const { runRenewalTasks } = await import('./renewal-followups.js'); out.tasks = await runRenewalTasks(env, { now }); }
  catch (e) { console.warn('renewal tasks failed', e.message); }

  // طلبات دفع مستنية
  let pending = 0;
  try { pending = (await env.DB.prepare(`SELECT COUNT(*) AS c FROM payment_requests WHERE status = 'pending'`).first())?.c || 0; } catch {}

  const lines = [];
  const add = (label, list) => { if (list.length) lines.push(`${label} (${list.length}): ${list.slice(0, 8).join('، ')}${list.length > 8 ? '…' : ''}`); };
  add('⏳ تجارب بتخلص خلال 3 أيام', summary.trialEnding);
  add('🔒 تجارب خلصت امبارح/النهارده', summary.trialEnded);
  add('💎 اشتراكات بتخلص خلال أسبوع', summary.paidEnding);
  add('⚠️ اشتراكات خلصت ولسه مجدّدتش', summary.paidEnded);
  add('🔒 اتقفلت النهارده (خلصت ومجدّدتش بعد التنبيه)', summary.locked || []);
  if (out.tasks?.created) lines.push(`🗂️ مهام تجديد اتولّدت للفريق: ${out.tasks.created}`);
  if (pending) lines.push(`💳 طلبات دفع مستنية مراجعة: ${pending}`);
  if (lines.length && NS.owner_summary) {
    const day = new Date(now).toISOString().slice(0, 10);
    await alertOwner(env, { key: `subs-daily:${day}`, title: 'ملخص الاشتراكات النهارده', body: lines.join('\n') + '\n\nالتفاصيل وأزرار الواتساب: لوحة الإدارة ← الاشتراكات', everySec: 20 * 3600 });
  }
  return { ...out, summary, pending };
}

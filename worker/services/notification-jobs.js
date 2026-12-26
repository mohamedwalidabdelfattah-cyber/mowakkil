// worker/services/notification-jobs.js
// مهام التذكيرات التلقائية + فحص الحدود

import { createNotification, getOfficePrefs } from '../routes/notifications.js';
import { cairoDay } from '../lib/ai-quota.js';
import { getLimits, getUsage } from '../middleware/feature-gate.js';
import { appealType, REMINDER_DAYS } from '../../web/js/appeal-deadlines.js';
import { limitationType, LIMITATION_REMINDER_DAYS } from '../../web/js/limitation.js';
import { POA_REMINDER_DAYS, labelOf, POA_TYPES } from '../../web/js/papers.js';
import { CONTRACT_REMINDER_DAYS, NOTICE_REMINDER_DAYS, addMonthsISO, noticeDate } from '../../web/js/contracts.js';

// ============================================================
// مساعدات التاريخ (توقيت القاهرة)
// ============================================================
function addDays(day, n) {
  const d = new Date(day + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
function daysBetween(a, b) {
  return Math.round((new Date(b + 'T00:00:00Z') - new Date(a + 'T00:00:00Z')) / 86400000);
}
function whenLabel(n) {
  return n === 0 ? 'النهارده' : n === 1 ? 'بكرة' : n === 2 ? 'بعد يومين' : `بعد ${n} ${n <= 10 ? 'أيام' : 'يوم'}`;
}
function fmt12(t) {
  if (!t) return '';
  const [h, m] = String(t).split(':').map(Number);
  return `${h % 12 || 12}:${String(m || 0).padStart(2, '0')} ${h < 12 ? 'ص' : 'م'}`;
}

// ============================================================
// تذكيرات الجلسات القادمة (قبلها بعدد الأيام اللي المكتب اختاره، افتراضي يوم)
// ============================================================
export async function checkUpcomingSessions(env) {
  try {
    const today = cairoDay();
    const { results: sessions } = await env.DB.prepare(
      `SELECT s.id, s.session_date, s.session_time, s.notes,
              c.id as case_id, c.case_number, c.court,
              cl.name as client_name,
              c.office_id
       FROM sessions s
       JOIN cases c ON c.id = s.case_id
       LEFT JOIN clients cl ON cl.id = c.client_id
       WHERE c.office_id IS NOT NULL
         AND c.deleted_at IS NULL
         AND date(s.session_date) BETWEEN date(?) AND date(?)
         AND NOT EXISTS (
           SELECT 1 FROM notifications n
           WHERE n.reference_type = 'session'
             AND n.reference_id = s.id
             AND n.type = 'session_reminder'
         )`
    ).bind(today, addDays(today, 7)).all();

    let made = 0;
    for (const s of (sessions || [])) {
      const prefs = await getOfficePrefs(env, s.office_id);
      // 0 = يوم الجلسة نفسه (كان بيتحوّل لـ 1 بالغلط عشان "|| 1")
      const raw = prefs.session_reminder_days;
      const lead = Math.min(Math.max(raw === null || raw === undefined || raw === '' || !Number.isFinite(Number(raw)) ? 1 : Number(raw), 0), 7);
      const left = daysBetween(today, String(s.session_date).slice(0, 10));
      if (left > lead) continue; // لسه بدري
      const ok = await createNotification(env, {
        officeId: s.office_id,
        type: 'session_reminder',
        title: `جلسة ${whenLabel(left)} — ${s.client_name || 'موكل'}`,
        body: `قضية ${s.case_number || '—'}${s.court ? ' · ' + s.court : ''}${s.session_time ? '\nالساعة ' + fmt12(s.session_time) : ''}${s.notes ? '\n' + s.notes : ''}`,
        link: `#case-${s.case_id}`,
        icon: '⚖️',
        priority: left <= 1 ? 'high' : 'normal',
        referenceType: 'session',
        referenceId: s.id,
        dueAt: s.session_date,
      });
      if (ok) made++;
    }
    return made;
  } catch (e) {
    console.error('checkUpcomingSessions failed:', e.message);
    return 0;
  }
}

// ============================================================
// تذكيرات المهام المستحقة (النهارده)
// ============================================================
export async function checkDueTasks(env) {
  try {
    const today = cairoDay();

    const { results: tasks } = await env.DB.prepare(
      `SELECT t.id, t.title, t.due_date, t.office_id, t.case_id,
              l.name as lawyer_name, c.case_number
       FROM tasks t
       LEFT JOIN lawyers l ON l.id = t.lawyer_id
       LEFT JOIN cases c ON c.id = t.case_id
       WHERE t.status = 'مفتوحة'
         AND date(t.due_date) = date(?)
         AND NOT EXISTS (
           SELECT 1 FROM notifications n
           WHERE n.reference_type = 'task'
             AND n.reference_id = t.id
             AND n.type = 'task_due'
         )`
    ).bind(today).all();

    let made = 0;
    for (const t of (tasks || [])) {
      const ok = await createNotification(env, {
        officeId: t.office_id,
        type: 'task_due',
        title: `مهمة مستحقة النهارده`,
        body: `${t.title}${t.case_number ? '\n📁 ' + t.case_number : ''}${t.lawyer_name ? '\n👤 ' + t.lawyer_name : ''}`,
        link: `#task-${t.id}`,
        icon: '✅',
        priority: 'high',
        referenceType: 'task',
        referenceId: t.id,
        dueAt: t.due_date,
      });
      if (ok) made++;
    }
    return made;
  } catch (e) {
    console.error('checkDueTasks failed:', e.message);
    return 0;
  }
}

// ============================================================
// تذكيرات مواعيد الأجندة (اجتماع، استشارة، موعد نهائي…)
//   موعد نهائي: قبله بـ 3 أيام + يوم + يومها
//   اجتماع / استشارة / إجراء: قبله بيوم + يومها
//   تذكير / شخصي / أخرى: يومها
// ============================================================
const EVENT_LEADS = { deadline: [3, 1, 0], meeting: [1, 0], consultation: [1, 0], procedure: [1, 0] };
const EVENT_LABELS = { deadline: 'موعد نهائي', meeting: 'اجتماع', consultation: 'استشارة', procedure: 'إجراء', reminder: 'تذكير', personal: 'موعد شخصي', other: 'موعد' };
const EVENT_ICONS = { deadline: '⏰', meeting: '🤝', consultation: '💬', procedure: '📋', reminder: '🔔', personal: '🙂', other: '📌' };

export async function checkAgendaEvents(env) {
  try {
    const today = cairoDay();
    const { results } = await env.DB.prepare(
      `SELECT e.id, e.office_id, e.user_id, e.kind, e.title, e.start_date, e.start_time, e.location,
              c.case_number, cl.name as client_name
       FROM agenda_events e
       LEFT JOIN cases c ON c.id = e.case_id
       LEFT JOIN clients cl ON cl.id = e.client_id
       WHERE e.done = 0 AND e.start_date BETWEEN ? AND ?
         AND NOT EXISTS (
           SELECT 1 FROM notifications n
           WHERE n.type = 'event_reminder' AND n.reference_type = 'event'
             AND n.reference_id = e.id AND date(n.created_at) = date('now')
         )`
    ).bind(today, addDays(today, 3)).all();

    let made = 0;
    for (const e of (results || [])) {
      const left = daysBetween(today, e.start_date);
      if (!(EVENT_LEADS[e.kind] || [0]).includes(left)) continue;
      // المواعيد الشخصية لصاحبها بس
      const personal = e.kind === 'personal' || e.kind === 'reminder';
      const ok = await createNotification(env, {
        officeId: e.office_id,
        userId: personal ? e.user_id : null,
        type: 'event_reminder',
        title: `${EVENT_LABELS[e.kind] || 'موعد'} ${whenLabel(left)} — ${e.title}`,
        body: [e.start_time ? 'الساعة ' + fmt12(e.start_time) : '', e.location ? '📍 ' + e.location : '',
          e.case_number ? '📁 ' + e.case_number : '', e.client_name ? '👤 ' + e.client_name : ''].filter(Boolean).join('\n') || null,
        link: '#agenda',
        icon: EVENT_ICONS[e.kind] || '📌',
        priority: e.kind === 'deadline' ? (left <= 1 ? 'urgent' : 'high') : (left === 0 ? 'high' : 'normal'),
        referenceType: 'event',
        referenceId: e.id,
        dueAt: e.start_date,
      });
      if (ok) made++;
    }
    return made;
  } catch (e) {
    console.error('checkAgendaEvents failed:', e.message);
    return 0;
  }
}

// ============================================================
// تذكيرات الأتعاب المتأخرة
// ============================================================
export async function checkOverdueFees(env) {
  try {
    const today = cairoDay();

    const { results: fees } = await env.DB.prepare(
      `SELECT f.id, f.amount_due, f.amount_paid, f.due_date, f.office_id,
              cl.name as client_name, c.case_number
       FROM fees f
       LEFT JOIN clients cl ON cl.id = f.client_id
       LEFT JOIN cases c ON c.id = f.case_id
       WHERE f.status != 'مدفوع بالكامل'
         AND f.due_date < ?
         AND (julianday(?) - julianday(f.due_date)) >= 7
         AND NOT EXISTS (
           SELECT 1 FROM notifications n
           WHERE n.reference_type = 'fee'
             AND n.reference_id = f.id
             AND n.type = 'fee_overdue'
             AND date(n.created_at) >= date('now', '-7 days')
         )`
    ).bind(today, today).all();

    for (const f of (fees || [])) {
      const remaining = (f.amount_due || 0) - (f.amount_paid || 0);
      await createNotification(env, {
        officeId: f.office_id,
        type: 'fee_overdue',
        title: `💰 أتعاب متأخرة — ${f.client_name || 'موكل'}`,
        body: `متبقي: ${remaining.toLocaleString('en-US')} ج\n${f.case_number ? '📁 قضية ' + f.case_number : ''}`,
        link: '#fees',
        icon: '💰',
        priority: 'urgent',
        referenceType: 'fee',
        referenceId: f.id,
        dueAt: f.due_date,
      });
    }

    return fees?.length || 0;
  } catch (e) {
    console.error('checkOverdueFees failed:', e.message);
    return 0;
  }
}

// ============================================================
// ⚠️ فحص حدود الباقة (80% / 100%)
// ============================================================
export async function checkUsageLimits(env) {
  try {
    const { results: subs } = await env.DB.prepare(
      `SELECT office_id, plan, status
       FROM subscriptions
       WHERE status IN ('trial', 'active')`
    ).all();

    let count = 0;

    for (const sub of (subs || [])) {
      const limits = getLimits(sub.plan);
      const usage = await getUsage(env, sub.office_id);

      const checks = [
        { key: 'users',   used: usage.users,      limit: limits.max_users,      icon: '👥', label: 'المستخدمين' },
        { key: 'cases',   used: usage.cases,      limit: limits.max_cases,      icon: '⚖️', label: 'القضايا' },
        { key: 'clients', used: usage.clients,    limit: limits.max_clients,    icon: '👤', label: 'الموكلين' },
        { key: 'storage', used: usage.storage_mb, limit: limits.max_storage_mb, icon: '💾', label: 'التخزين' },
      ];

      for (const c of checks) {
        if (c.limit === -1) continue;
        const pct = c.used / c.limit;

        // ⛔ 100% — إشعار يومي بدون تكرار
        if (c.used >= c.limit) {
          const exists = await env.DB.prepare(
            `SELECT 1 FROM notifications
             WHERE office_id = ? AND type = 'limit_reached'
               AND reference_type = 'limit' AND reference_id = ?
               AND date(created_at) = date('now')`
          ).bind(sub.office_id, c.key).first();

          if (!exists) {
            await createNotification(env, {
              officeId: sub.office_id,
              type: 'limit_reached',
              title: `⛔ وصلت للحد الأقصى — ${c.label}`,
              body: `${c.used} / ${c.limit} — ترقّي باقتك لزيادة الحد`,
              link: '#subscription',
              icon: '⛔',
              priority: 'urgent',
              referenceType: 'limit',
              referenceId: c.key,
            });
            count++;
          }
        }
        // ⚠️ 80% — تحذير كل 3 أيام
        else if (pct >= 0.8) {
          const exists = await env.DB.prepare(
            `SELECT 1 FROM notifications
             WHERE office_id = ? AND type = 'limit_warning'
               AND reference_type = 'limit' AND reference_id = ?
               AND created_at >= datetime('now', '-3 days')`
          ).bind(sub.office_id, c.key).first();

          if (!exists) {
            await createNotification(env, {
              officeId: sub.office_id,
              type: 'limit_warning',
              title: `⚠️ اقتربت من الحد — ${c.label}`,
              body: `استخدمت ${c.used} من ${c.limit} (${Math.round(pct * 100)}%)`,
              link: '#subscription',
              icon: '⚠️',
              priority: 'high',
              referenceType: 'limit',
              referenceId: c.key,
            });
            count++;
          }
        }
      }
    }

    return count;
  } catch (e) {
    console.error('checkUsageLimits failed:', e.message);
    return 0;
  }
}

// ============================================================
// تشغيل كل المهام
// ============================================================
// ============================================================
// مواعيد الطعن في الأحكام: تنبيه قبل آخر يوم بـ 7 و3 ويوم، ويوم الميعاد نفسه
// (الميعاد نفسه اتحسب وقت تسجيل الحكم — worker/routes/judgments.js)
// ============================================================
export async function checkAppealDeadlines(env) {
  try {
    const today = cairoDay();
    const { results } = await env.DB.prepare(
      `SELECT j.id, j.deadline, j.appeal_type, j.office_id, j.case_id, c.case_number, cl.name AS client_name
       FROM judgments j
       JOIN cases c ON c.id = j.case_id AND c.office_id = j.office_id
       LEFT JOIN clients cl ON cl.id = c.client_id
       WHERE j.status = 'open' AND j.deleted_at IS NULL AND c.deleted_at IS NULL
         AND j.deadline IN (?, ?, ?, ?)
         AND NOT EXISTS (
           SELECT 1 FROM notifications n
           WHERE n.reference_type = 'judgment' AND n.reference_id = j.id
             AND n.type = 'appeal_deadline' AND date(n.created_at) = date('now')
         )`
    ).bind(...REMINDER_DAYS.map(n => addDays(today, n))).all();
    let made = 0;
    for (const j of (results || [])) {
      const left = daysBetween(today, j.deadline);
      const t = appealType(j.appeal_type);
      const ok = await createNotification(env, {
        officeId: j.office_id,
        type: 'appeal_deadline',
        title: `⏳ ${left === 0 ? 'النهارده آخر يوم' : `آخر ميعاد ${whenLabel(left)}`} — ${t?.short || 'الطعن'}`,
        body: `قضية ${j.case_number || '—'}${j.client_name ? ' · ' + j.client_name : ''}\nآخر يوم: ${j.deadline} — راجع الميعاد واعمل الصحيفة من شاشة الأحكام.`,
        link: `#case-${j.case_id}`,
        icon: '⏳',
        priority: left <= 1 ? 'urgent' : left <= 3 ? 'high' : 'normal',
        referenceType: 'judgment',
        referenceId: j.id,
        dueAt: j.deadline,
      });
      if (ok) made++;
    }
    return made;
  } catch (e) {
    console.error('checkAppealDeadlines failed:', e.message);
    return 0;
  }
}

// ============================================================
// التقادم: آخر يوم قبل ما الحق يسقط (قبله بـ 30 و7 ويوم ويومه) — من غير تكرار في نفس اليوم
// ============================================================
export async function checkLimitationDeadlines(env) {
  try {
    const today = cairoDay();
    const { results } = await env.DB.prepare(
      `SELECT l.id, l.deadline, l.lim_type, l.title, l.office_id, l.case_id, c.case_number
       FROM limitations l
       LEFT JOIN cases c ON c.id = l.case_id AND c.office_id = l.office_id
       WHERE l.status = 'open' AND l.state = 'running' AND l.deleted_at IS NULL
         AND (l.case_id IS NULL OR c.deleted_at IS NULL)
         AND l.deadline IN (?, ?, ?, ?)
         AND NOT EXISTS (
           SELECT 1 FROM notifications n
           WHERE n.reference_type = 'limitation' AND n.reference_id = l.id
             AND n.type = 'limitation_deadline' AND date(n.created_at) = date('now')
         )`
    ).bind(...LIMITATION_REMINDER_DAYS.map(n => addDays(today, n))).all();
    let made = 0;
    for (const l of (results || [])) {
      const left = daysBetween(today, l.deadline);
      const t = limitationType(l.lim_type);
      const ok = await createNotification(env, {
        officeId: l.office_id,
        type: 'limitation_deadline',
        title: `⌛ ${left === 0 ? 'النهارده آخر يوم قبل التقادم' : `التقادم بيكتمل ${whenLabel(left)}`} — ${l.title}`,
        body: `${t?.label || 'حق'}${l.case_number ? ` · قضية ${l.case_number}` : ''}\nآخر يوم: ${l.deadline} — اتخذ إجراء يقطع التقادم (دعوى، إنذار، حجز) أو راجع المدة.`,
        link: '#limitations',
        icon: '⌛',
        priority: left <= 1 ? 'urgent' : left <= 7 ? 'high' : 'normal',
        referenceType: 'limitation',
        referenceId: l.id,
        dueAt: l.deadline,
      });
      if (ok) made++;
    }
    return made;
  } catch (e) {
    console.error('checkLimitationDeadlines failed:', e.message);
    return 0;
  }
}

// التوكيلات اللي بتخلص (قبلها بـ 30 و7 ويوم ويومها) — بيقرا بفهرس idx_poas_expiry بس
export async function checkPoaExpiry(env) {
  try {
    const today = cairoDay();
    const { results } = await env.DB.prepare(
      `SELECT p.id, p.office_id, p.expiry_date, p.poa_number, p.notary_office, p.poa_type, cl.name AS client_name, p.client_id
       FROM poas p
       JOIN clients cl ON cl.id = p.client_id AND cl.office_id = p.office_id AND cl.deleted_at IS NULL
       WHERE p.expiry_date IN (?, ?, ?, ?) AND p.deleted_at IS NULL AND p.revoked_at IS NULL
         AND NOT EXISTS (
           SELECT 1 FROM notifications n
           WHERE n.reference_type = 'poa' AND n.reference_id = p.id
             AND n.type = 'poa_expiry' AND date(n.created_at) = date('now')
         )`
    ).bind(...POA_REMINDER_DAYS.map(n => addDays(today, n))).all();
    let made = 0;
    for (const p of (results || [])) {
      const left = daysBetween(today, p.expiry_date);
      const ok = await createNotification(env, {
        officeId: p.office_id,
        type: 'poa_expiry',
        title: `📜 ${left === 0 ? 'التوكيل بيخلص النهارده' : `التوكيل بيخلص ${whenLabel(left)}`} — ${p.client_name}`,
        body: `توكيل ${labelOf(POA_TYPES, p.poa_type) || ''}${p.poa_number ? ' رقم ' + p.poa_number : ''}${p.notary_office ? ' · ' + p.notary_office : ''}\nبينتهي: ${p.expiry_date} — كلّم الموكل يجدده.`,
        link: '#papers',
        icon: '📜',
        priority: left <= 1 ? 'urgent' : left <= 7 ? 'high' : 'normal',
        referenceType: 'poa',
        referenceId: p.id,
        dueAt: p.expiry_date,
      });
      if (ok) made++;
    }
    return made;
  } catch (e) {
    console.error('checkPoaExpiry failed:', e.message);
    return 0;
  }
}

// ============================================================
// العقود (حسابات الشركات بس — الجدول فاضي لأي مكتب):
// 1) العقد الساري اللي تاريخ نهايته عدّى: بيتجدد لوحده لو «تجديد تلقائي»، وإلا بيبقى «انتهى»
// 2) تنبيه قبل النهاية (90/60/30/7/يومها) وقبل آخر ميعاد للإخطار بعدم التجديد (30/14/7/1/يومه)
// كله بيقرا بفهارس end_date و notice_date
// ============================================================
export async function checkContracts(env) {
  let made = 0;
  try {
    const today = cairoDay();
    const { results: past } = await env.DB.prepare(
      `SELECT id, office_id, title, end_date, auto_renew, renewal_months, notice_days FROM contracts
        WHERE end_date < ? AND status = 'active' AND deleted_at IS NULL LIMIT 200`
    ).bind(today).all();
    for (const k of (past || [])) {
      if (k.auto_renew) {
        const months = Number(k.renewal_months) > 0 ? Number(k.renewal_months) : 12;
        let end = k.end_date;
        for (let i = 0; i < 50 && end < today; i++) end = addMonthsISO(end, months);
        const nd = noticeDate(end, k.notice_days, 1);
        const r = await env.DB.prepare(
          `UPDATE contracts SET end_date = ?, notice_date = ?, updated_at = datetime('now') WHERE id = ? AND status = 'active' AND end_date = ?`
        ).bind(end, nd, k.id, k.end_date).run();
        if (!r.meta.changes) continue;
        await env.DB.prepare(
          `INSERT INTO contract_events (office_id, contract_id, action, from_status, to_status, note) VALUES (?,?,?,?,?,?)`
        ).bind(k.office_id, k.id, 'auto_renew', 'active', 'active', `اتجدد تلقائي — النهاية الجديدة ${end}`).run();
        if (await createNotification(env, {
          officeId: k.office_id, type: 'contract_renewed',
          title: `🔁 العقد اتجدد تلقائي — ${k.title}`,
          body: `فات ميعاد الإخطار بعدم التجديد، فالعقد اتجدد ${months} شهر.\nالنهاية الجديدة: ${end}`,
          link: '#contracts', icon: '🔁', priority: 'high', referenceType: 'contract', referenceId: k.id, dueAt: end,
        })) made++;
      } else {
        const r = await env.DB.prepare(
          `UPDATE contracts SET status = 'expired', updated_at = datetime('now') WHERE id = ? AND status = 'active'`
        ).bind(k.id).run();
        if (!r.meta.changes) continue;
        await env.DB.prepare(
          `INSERT INTO contract_events (office_id, contract_id, action, from_status, to_status, note) VALUES (?,?,?,?,?,?)`
        ).bind(k.office_id, k.id, 'auto_expire', 'active', 'expired', `انتهى في ${k.end_date}`).run();
      }
    }

    const notSentToday = type => `AND NOT EXISTS (SELECT 1 FROM notifications n WHERE n.reference_type = 'contract'
          AND n.reference_id = k.id AND n.type = '${type}' AND date(n.created_at) = date('now'))`;
    const { results: ending } = await env.DB.prepare(
      `SELECT k.id, k.office_id, k.title, k.end_date, k.auto_renew, cl.name AS client_name FROM contracts k
         LEFT JOIN clients cl ON cl.id = k.client_id AND cl.office_id = k.office_id
        WHERE k.end_date IN (?, ?, ?, ?, ?) AND k.status IN ('signed','active') AND k.deleted_at IS NULL
          ${notSentToday('contract_expiry')}`
    ).bind(...CONTRACT_REMINDER_DAYS.map(n => addDays(today, n))).all();
    for (const k of (ending || [])) {
      const left = daysBetween(today, k.end_date);
      if (await createNotification(env, {
        officeId: k.office_id, type: 'contract_expiry',
        title: `📑 ${left === 0 ? 'العقد بيخلص النهارده' : `العقد بيخلص ${whenLabel(left)}`} — ${k.title}`,
        body: `${k.client_name ? k.client_name + ' · ' : ''}بينتهي: ${k.end_date}${k.auto_renew ? ' (بيتجدد تلقائي)' : ''}\nقرر: تجديد، إعادة تفاوض، ولا إنهاء.`,
        link: '#contracts', icon: '📑', priority: left <= 7 ? 'high' : 'normal', referenceType: 'contract', referenceId: k.id, dueAt: k.end_date,
      })) made++;
    }

    const { results: notice } = await env.DB.prepare(
      `SELECT k.id, k.office_id, k.title, k.end_date, k.notice_date, cl.name AS client_name FROM contracts k
         LEFT JOIN clients cl ON cl.id = k.client_id AND cl.office_id = k.office_id
        WHERE k.notice_date IN (?, ?, ?, ?, ?) AND k.auto_renew = 1 AND k.status IN ('signed','active') AND k.deleted_at IS NULL
          ${notSentToday('contract_notice')}`
    ).bind(...NOTICE_REMINDER_DAYS.map(n => addDays(today, n))).all();
    for (const k of (notice || [])) {
      const left = daysBetween(today, k.notice_date);
      if (await createNotification(env, {
        officeId: k.office_id, type: 'contract_notice',
        title: `⏰ ${left === 0 ? 'النهارده آخر يوم للإخطار بعدم التجديد' : `آخر ميعاد للإخطار بعدم التجديد ${whenLabel(left)}`} — ${k.title}`,
        body: `${k.client_name ? k.client_name + ' · ' : ''}لو مبعتّوش إخطار لحد ${k.notice_date} العقد هيتجدد لوحده (النهاية الحالية ${k.end_date}).`,
        link: '#contracts', icon: '⏰', priority: left <= 1 ? 'urgent' : 'high', referenceType: 'contract', referenceId: k.id, dueAt: k.notice_date,
      })) made++;
    }
  } catch (e) {
    console.error('checkContracts failed:', e.message);
  }
  return made;
}

// طلبات الإدارات اللي عدّت ميعاد الرد: تنبيه للمسؤول (أو للفريق لو مفيش مسؤول والطلب مش سري) — مرة في اليوم
export async function checkLegalRequests(env) {
  let made = 0;
  try {
    const today = cairoDay();
    const { results } = await env.DB.prepare(
      `SELECT q.id, q.office_id, q.title, q.ref_no, q.due_date, q.assigned_to, q.confidential, q.department FROM legal_requests q
        WHERE q.status IN ('new','in_review','needs_info') AND q.due_date < ? AND q.deleted_at IS NULL
          AND NOT EXISTS (SELECT 1 FROM notifications n WHERE n.reference_type = 'legal_request' AND n.reference_id = q.id
                            AND n.type = 'legal_request_overdue' AND date(n.created_at) = date('now'))
        LIMIT 300`
    ).bind(today).all();
    for (const q of results || []) {
      if (!q.assigned_to && q.confidential) continue;
      const late = daysBetween(q.due_date, today);
      if (await createNotification(env, {
        officeId: q.office_id, userId: q.assigned_to || null, type: 'legal_request_overdue',
        title: `⏰ طلب متأخر ${late} يوم — ${q.department ? q.department + ': ' : ''}${q.title}`.slice(0, 200),
        body: `رقم ${q.ref_no || q.id} · كان المفروض الرد يوم ${q.due_date}`,
        link: '#requests', icon: '⏰', priority: late >= 3 ? 'urgent' : 'high', referenceType: 'legal_request', referenceId: q.id,
      })) made++;
    }
  } catch (e) { console.error('checkLegalRequests failed:', e.message); }
  return made;
}

// حزمة العقارات: ملخص يومي واحد لكل شركة (مش إشعار لكل شيك): مستحق النهارده + متأخر مش متعلّم + مرتد من غير قضية
export async function checkRealEstate(env) {
  let made = 0;
  try {
    const today = cairoDay();
    const { results } = await env.DB.prepare(
      `SELECT x.office_id,
              SUM(CASE WHEN x.status = 'pending' AND x.due_date = ? THEN 1 ELSE 0 END) AS due_today,
              SUM(CASE WHEN x.status = 'pending' AND x.due_date = ? THEN x.amount ELSE 0 END) AS due_amount,
              SUM(CASE WHEN x.status = 'pending' AND x.due_date < ? THEN 1 ELSE 0 END) AS overdue,
              SUM(CASE WHEN x.status = 'bounced' AND x.case_id IS NULL THEN 1 ELSE 0 END) AS bounced
         FROM re_payments x JOIN office_settings s ON s.office_id = x.office_id AND s.org_type = 'company'
        WHERE x.deleted_at IS NULL AND ((x.status = 'pending' AND x.due_date <= ?) OR (x.status = 'bounced' AND x.case_id IS NULL))
          AND NOT EXISTS (SELECT 1 FROM notifications n WHERE n.office_id = x.office_id AND n.type = 're_payments_due' AND date(n.created_at) = date('now'))
        GROUP BY x.office_id LIMIT 500`
    ).bind(today, today, today, today).all();
    for (const r of results || []) {
      const parts = [];
      if (r.due_today) parts.push(`${r.due_today} مستحق النهارده (${Math.round(r.due_amount).toLocaleString('en-US')})`);
      if (r.overdue) parts.push(`${r.overdue} متأخر لسه متعلّمش اتحصّل ولا ارتد`);
      if (r.bounced) parts.push(`${r.bounced} شيك مرتد من غير قضية`);
      if (!parts.length) continue;
      if (await createNotification(env, {
        officeId: r.office_id, userId: null, type: 're_payments_due',
        title: r.due_today ? `🏢 ${r.due_today} شيك/قسط مستحق النهارده` : '🏢 متابعة الشيكات والأقساط',
        body: parts.join(' · '), link: '#realestate', icon: '🏢', priority: r.bounced || r.overdue ? 'high' : 'normal',
        referenceType: 're_daily', referenceId: r.office_id,
      })) made++;
    }
  } catch (e) { console.error('checkRealEstate failed:', e.message); }
  return made;
}

export async function runNotificationJobs(env) {
  console.log('=== Running notification jobs ===');
  const [sessions, tasks, fees, limits, events, appeals, prescriptions, poas, contracts, requests, realestate] = await Promise.all([
    checkUpcomingSessions(env),
    checkDueTasks(env),
    checkOverdueFees(env),
    checkUsageLimits(env),
    checkAgendaEvents(env),
    checkAppealDeadlines(env),
    checkLimitationDeadlines(env),
    checkPoaExpiry(env),
    checkContracts(env),
    checkLegalRequests(env),
    checkRealEstate(env),
  ]);
  console.log(`✅ Created notifications: sessions=${sessions}, tasks=${tasks}, fees=${fees}, limits=${limits}, events=${events}, appeals=${appeals}, prescriptions=${prescriptions}, poas=${poas}, contracts=${contracts}, requests=${requests}, realestate=${realestate}`);
  return { sessions, tasks, fees, limits, events, appeals, prescriptions, poas, contracts, requests, realestate };
}
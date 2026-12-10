// worker/routes/sa-subscriptions.js
// لوحة الإدارة ← «الاشتراكات»: حالة كل مكتب (تجربة/بتخلص/خلصت/مدفوع/بيخلص/منتهي/مدى الحياة/موقوف)
// + الإجراءات: تفعيل باقة بمدة، مد التجربة، تحديد تاريخ النهاية، إيقاف، تشغيل. كل إجراء بيتسجل وبيوصل للعميل إشعار.
// القراءة: جدول المكاتب كله مرة واحدة (مئات الصفوف) بـ JOIN على المفاتيح — من غير عدّ قضايا/موكلين.

import { ok, fail } from '../lib/response.js';
import { toInt, safeJson } from '../lib/validation.js';
import { audit } from '../lib/audit.js';
import { officeScope, canSeeOffice, maskContact } from '../lib/sa-permissions.js';
import {
  officeState, activatePlan, extendTrial, setEndDate, suspendOffice, resumeOffice, PLAN_LABELS,
} from '../services/subscription-control.js';

export const routes = [
  { method: 'GET',  path: '/api/superadmin/subscriptions', handler: list },
  { method: 'POST', path: /^\/api\/superadmin\/offices\/(\d+)\/subscription$/, handler: act },
];

async function list({ env, superAdmin }) {
  const scope = officeScope(superAdmin);
  const { results } = await env.DB.prepare(
    `SELECT o.id, o.name, o.name_ar, o.status AS office_status, o.trial_ends_at, o.suspended_reason, o.created_at,
            COALESCE(os.country, 'EG') AS country,
            s.plan, s.status AS sub_status, s.expires_at, s.amount_paid, s.updated_at AS sub_updated_at,
            ofu.assigned_to, sa.full_name AS assigned_name, ofu.next_followup_at,
            (SELECT full_name FROM users u WHERE u.office_id = o.id AND u.role = 'admin' ORDER BY u.id LIMIT 1) AS owner_name,
            (SELECT phone FROM users u WHERE u.office_id = o.id AND u.role = 'admin' ORDER BY u.id LIMIT 1) AS owner_phone,
            (SELECT id FROM payment_requests pr WHERE pr.office_id = o.id AND pr.status = 'pending' LIMIT 1) AS pending_request
     FROM offices o
     LEFT JOIN subscriptions s ON s.office_id = o.id
     LEFT JOIN office_settings os ON os.office_id = o.id
     LEFT JOIN office_followup ofu ON ofu.office_id = o.id
     LEFT JOIN super_admins sa ON sa.id = ofu.assigned_to
     WHERE 1 = 1 ${scope.sql}
     ORDER BY o.id DESC`
  ).bind(...scope.binds).all();

  const now = Date.now();
  const counts = {};
  const rows = (results || []).map(r => {
    const st = officeState(r, now);
    counts[st.key] = (counts[st.key] || 0) + 1;
    const m = maskContact(superAdmin, r, r.assigned_to);
    return {
      id: r.id, name: r.name_ar || r.name, country: r.country,
      owner_name: m.owner_name, owner_phone: m.owner_phone, contact_hidden: m.contact_hidden || false,
      office_status: r.office_status, suspended_reason: r.suspended_reason,
      plan: r.plan, plan_label: PLAN_LABELS[r.plan] || r.plan || '—',
      trial_ends_at: r.trial_ends_at, expires_at: r.expires_at, amount_paid: r.amount_paid || 0,
      state: st.key, end: st.end, days: st.days ?? null, blocked: st.blocked,
      pending_request: r.pending_request || null, created_at: r.created_at,
      assigned_name: r.assigned_name || null, next_followup_at: r.next_followup_at || null,
    };
  });
  return ok(env, { rows, counts, enforce_paid_expiry: String(env.ENFORCE_PAID_EXPIRY || '') === '1' });
}

async function act({ request, env, params, superAdmin }) {
  const id = toInt(params[0]);
  if (!id) return fail(env, 'id غلط', 400);
  if (!(await canSeeOffice(env, superAdmin, id))) return fail(env, 'المكتب مش موجود', 404);
  const b = await safeJson(request);
  if (!b?.action) return fail(env, 'اختار الإجراء', 400);
  const by = superAdmin.admin_id;
  const reason = String(b.reason || '').trim().slice(0, 300);
  const notify = b.notify !== false;

  let res;
  try {
    switch (b.action) {
      case 'activate':
        res = await activatePlan(env, { officeId: id, plan: b.plan, days: b.days, until: b.until || null, by, reason, notify,
          payment: b.amount ? { amount: Number(b.amount), method: b.method || 'يدوي', ref: b.ref || null } : null });
        break;
      case 'extend_trial': res = await extendTrial(env, { officeId: id, days: b.days, by, reason, notify }); break;
      case 'set_end':      res = await setEndDate(env, { officeId: id, date: b.date, by, reason, notify }); break;
      case 'suspend':      res = await suspendOffice(env, { officeId: id, reason, by }); break;
      case 'resume':       res = await resumeOffice(env, { officeId: id, by }); break;
      default: return fail(env, 'الإجراء غلط', 400);
    }
  } catch (e) {
    return fail(env, e.message, 400);
  }
  await audit(env, {
    office_id: id, action: 'subscription_' + b.action, entity: 'subscription', entity_id: id, request,
    metadata: { by, plan: b.plan || null, days: b.days || null, date: b.date || b.until || null, reason: reason || null, result: res },
  });
  return ok(env, { done: true, ...res });
}

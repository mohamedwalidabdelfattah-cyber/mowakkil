// worker/routes/outside-counsel.js
// وضع الشركة: سجل المحامين ومكاتب المحاماة الخارجيين اللي الشركة بتشغّلهم، وقضايا كل واحد وميزانيتها
import { ok, fail } from '../lib/response.js';
import { audit } from '../lib/audit.js';
import { isStr, toInt, safeJson } from '../lib/validation.js';
import { caseScope } from '../lib/permissions.js';

export const routes = [
  { method: 'GET',    path: '/api/outside-counsel', handler: list },
  { method: 'POST',   path: '/api/outside-counsel', handler: create },
  { method: 'PATCH',  path: /^\/api\/outside-counsel\/(\d+)$/, handler: update },
  { method: 'DELETE', path: /^\/api\/outside-counsel\/(\d+)$/, handler: remove },
];

const clean = (v, max) => (v == null || String(v).trim() === '' ? null : String(v).trim().slice(0, max));

async function list({ env, officeId, url, access, authUser }) {
  const all = url.searchParams.get('include_inactive') === '1';
  const sc = caseScope(access, authUser, 'c.id');
  const { results } = await env.DB.prepare(
    `SELECT o.id, o.name, o.contact_name, o.phone, o.email, o.specialty, o.notes, o.active, o.created_at,
            (SELECT COUNT(*) FROM cases c WHERE c.office_id = o.office_id AND c.outside_counsel_id = o.id AND c.deleted_at IS NULL AND c.status != 'مؤرشفة'${sc.sql}) AS open_cases,
            (SELECT COALESCE(SUM(c.outside_budget), 0) FROM cases c WHERE c.office_id = o.office_id AND c.outside_counsel_id = o.id AND c.deleted_at IS NULL${sc.sql}) AS total_budget,
            -- المصروف الفعلي على قضاياه: مصروفات عامة على القضية + مصاريف الجلسات + مصاريف المهام
            (SELECT COALESCE(SUM(e.total_amount), 0) FROM expenses e JOIN cases c ON c.id = e.case_id
              WHERE e.office_id = o.office_id AND c.office_id = o.office_id AND c.outside_counsel_id = o.id AND c.deleted_at IS NULL${sc.sql})
            + (SELECT COALESCE(SUM(se.amount), 0) FROM session_expenses se JOIN sessions s ON s.id = se.session_id JOIN cases c ON c.id = s.case_id
              WHERE c.office_id = o.office_id AND c.outside_counsel_id = o.id AND c.deleted_at IS NULL${sc.sql})
            + (SELECT COALESCE(SUM(te.amount), 0) FROM task_expenses te JOIN tasks t ON t.id = te.task_id JOIN cases c ON c.id = t.case_id
              WHERE te.office_id = o.office_id AND c.office_id = o.office_id AND c.outside_counsel_id = o.id AND c.deleted_at IS NULL${sc.sql}) AS total_spent
       FROM outside_counsel o
      WHERE o.office_id = ?${all ? '' : ' AND o.active = 1'}
      ORDER BY o.active DESC, o.name`
  ).bind(...sc.binds, ...sc.binds, ...sc.binds, ...sc.binds, ...sc.binds, officeId).all();
  return ok(env, results || []);
}

function readBody(b, partial) {
  const out = {};
  if (!partial || b.name !== undefined) {
    if (!isStr(String(b.name || '').trim(), 200)) return { error: 'اكتب اسم المحامي أو المكتب' };
    out.name = String(b.name).trim();
  }
  for (const [k, max] of [['contact_name', 200], ['phone', 30], ['email', 200], ['specialty', 200], ['notes', 2000]]) {
    if (b[k] !== undefined) out[k] = clean(b[k], max);
  }
  if (b.active !== undefined) out.active = b.active ? 1 : 0;
  return out;
}

async function create({ request, env, authUser, officeId }) {
  const b = await safeJson(request);
  if (!b) return fail(env, 'JSON غلط', 400);
  const f = readBody(b, false);
  if (f.error) return fail(env, f.error, 400);
  const r = await env.DB.prepare(
    `INSERT INTO outside_counsel (office_id, name, contact_name, phone, email, specialty, notes) VALUES (?,?,?,?,?,?,?)`
  ).bind(officeId, f.name, f.contact_name ?? null, f.phone ?? null, f.email ?? null, f.specialty ?? null, f.notes ?? null).run();
  const id = r.meta.last_row_id;
  await audit(env, { office_id: officeId, user_id: authUser.user_id, action: 'create', entity: 'outside_counsel', entity_id: id, request });
  return ok(env, { id, ...f }, 201);
}

async function update({ request, env, authUser, officeId, params }) {
  const id = toInt(params[0]);
  const b = await safeJson(request);
  if (!b) return fail(env, 'JSON غلط', 400);
  const f = readBody(b, true);
  if (f.error) return fail(env, f.error, 400);
  const keys = Object.keys(f);
  if (!keys.length) return fail(env, 'مفيش تغييرات', 400);
  const r = await env.DB.prepare(`UPDATE outside_counsel SET ${keys.map(k => `${k} = ?`).join(', ')} WHERE id = ? AND office_id = ?`)
    .bind(...keys.map(k => f[k]), id, officeId).run();
  if (!r.meta.changes) return fail(env, 'المحامي مش موجود', 404);
  await audit(env, { office_id: officeId, user_id: authUser.user_id, action: 'update', entity: 'outside_counsel', entity_id: id, request });
  return ok(env, { id, ...f });
}

// الحذف = إيقاف (القضايا القديمة بتفضل مربوطة بيه وبتظهر في التقارير)
async function remove({ env, authUser, officeId, params, request }) {
  const id = toInt(params[0]);
  const r = await env.DB.prepare('UPDATE outside_counsel SET active = 0 WHERE id = ? AND office_id = ?').bind(id, officeId).run();
  if (!r.meta.changes) return fail(env, 'المحامي مش موجود', 404);
  await audit(env, { office_id: officeId, user_id: authUser.user_id, action: 'delete', entity: 'outside_counsel', entity_id: id, request });
  return ok(env, { deleted: true });
}

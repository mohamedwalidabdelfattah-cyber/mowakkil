// تنبيهات وقت الإضافة (مش بتمنع الحفظ — بترجع warnings والشاشة بتعرضها):
//  - تعارض مصالح: الموكل الجديد اسمه زي خصم في قضية تانية، أو خصم القضية الجديدة موكل عندنا
//  - رقم قضية مكرر في نفس المكتب
//  - جلستين في نفس الوقت لنفس المحامي

/** توحيد الاسم العربي للمقارنة: الهمزات والتاء المربوطة والياء والمسافات والتشكيل */
export function normName(s) {
  return String(s || '')
    .replace(/[\u064B-\u0652\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي')
    .replace(/^(ال|السيد|السيده|الاستاذ|الاستاذه|شركه)\s+/g, '')
    .replace(/\s+/g, ' ').trim().toLowerCase();
}

/** نفس الشخص تقريباً: نفس الاسم بعد التوحيد، أو الاسم الأقصر (كلمتين على الأقل) جوه الأطول */
export function sameName(a, b) {
  const x = normName(a), y = normName(b);
  if (!x || !y) return false;
  if (x === y) return true;
  const [short, long] = x.length <= y.length ? [x, y] : [y, x];
  return short.split(' ').length >= 2 && (` ${long} `).includes(` ${short} `);
}

/** الموكل الجديد: هل اسمه خصم في قضية عندنا؟ */
export async function clientConflicts(env, officeId, name) {
  const { results } = await env.DB.prepare(
    `SELECT id, case_number, opponent_name FROM cases
     WHERE office_id = ? AND deleted_at IS NULL AND opponent_name IS NOT NULL AND opponent_name != ''`
  ).bind(officeId).all();
  return (results || []).filter(c => sameName(c.opponent_name, name)).slice(0, 3)
    .map(c => `تعارض مصالح محتمل: «${name}» خصم في القضية ${c.case_number || '#' + c.id}`);
}

/** القضية الجديدة: هل الخصم موكل عندنا؟ وهل رقم القضية متكرر؟ */
export async function caseWarnings(env, officeId, { id, opponent_name, case_number, court }) {
  const out = [];
  if (opponent_name && String(opponent_name).trim()) {
    const { results } = await env.DB.prepare(
      `SELECT id, name FROM clients WHERE office_id = ? AND deleted_at IS NULL`
    ).bind(officeId).all();
    for (const c of (results || []).filter(c => sameName(c.name, opponent_name)).slice(0, 3)) {
      out.push(`تعارض مصالح محتمل: الخصم «${opponent_name}» موكل عندك (${c.name})`);
    }
  }
  const num = String(case_number || '').trim();
  if (num) {
    const dup = await env.DB.prepare(
      `SELECT id, court FROM cases WHERE office_id = ? AND deleted_at IS NULL AND id != ?
         AND TRIM(case_number) = ? ${court ? 'AND (court IS NULL OR court = ?)' : ''} LIMIT 1`
    ).bind(officeId, id || 0, num, ...(court ? [court] : [])).first();
    if (dup) out.push(`فيه قضية تانية بنفس الرقم ${num}${dup.court ? ' في ' + dup.court : ''} — اتأكد إنها مش متكررة`);
  }
  return out;
}

/** جلسة جديدة: نفس اليوم والساعة لنفس المحامي (أعضاء القضية) في قضية تانية */
export async function sessionWarnings(env, officeId, { caseId, date, time, excludeId }) {
  if (!time) return [];
  const { results } = await env.DB.prepare(
    `SELECT DISTINCT s.id, c.case_number, c.court, u.full_name
     FROM sessions s
     JOIN cases c ON c.id = s.case_id AND c.office_id = ? AND c.deleted_at IS NULL
     JOIN case_members m2 ON m2.case_id = c.id
     JOIN case_members m1 ON m1.user_id = m2.user_id AND m1.case_id = ?
     LEFT JOIN users u ON u.id = m2.user_id
     WHERE s.session_date = ? AND s.session_time = ? AND s.case_id != ? AND s.id != ?
     LIMIT 3`
  ).bind(officeId, caseId, date, time, caseId, excludeId || 0).all();
  return (results || []).map(r =>
    `${r.full_name || 'المحامي'} عنده جلسة تانية نفس الوقت (${time}) في القضية ${r.case_number || ''}${r.court ? ' — ' + r.court : ''}`);
}

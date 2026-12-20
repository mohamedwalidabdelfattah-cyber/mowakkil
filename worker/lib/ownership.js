// worker/lib/ownership.js
// قبل ما نربط أي حاجة (أتعاب، دفعة، مصروف، مهمة، فاتورة) بموكل أو قضية:
// لازم الموكل والقضية يكونوا تبع نفس المكتب، والقضية تبع نفس الموكل.
// من غير الفحص ده مكتب يقدر يكتب رقم موكل/قضية مكتب تاني ويشوف اسمه وموبايله في قوايمه.

/**
 * @returns {Promise<string|null>} رسالة الخطأ، أو null لو كله تمام
 */
// allowDeleted: للفلوس — الدفعة على أتعاب قضية اتحذفت لازم تفضل ممكنة (المهم إنها تبع نفس المكتب)
export async function refsError(env, officeId, { clientId = null, caseId = null, lawyerId = null, allowDeleted = false } = {}) {
  const alive = allowDeleted ? '' : ' AND deleted_at IS NULL';
  const cl = Number(clientId) || null;
  const cs = Number(caseId) || null;
  let caseRow = null;
  if (cs) {
    caseRow = await env.DB.prepare(
      'SELECT id, client_id FROM cases WHERE id = ? AND office_id = ?' + alive
    ).bind(cs, officeId).first();
    if (!caseRow) return 'القضية مش موجودة';
  }
  if (cl) {
    const c = await env.DB.prepare(
      'SELECT id FROM clients WHERE id = ? AND office_id = ?' + alive
    ).bind(cl, officeId).first();
    if (!c) return 'الموكل مش موجود';
  }
  const lw = Number(lawyerId) || null;
  if (lw) {
    const l = await env.DB.prepare('SELECT id FROM lawyers WHERE id = ? AND office_id = ?').bind(lw, officeId).first();
    if (!l) return 'المحامي مش موجود';
  }
  // في الفلوس (allowDeleted) بنكتفي بإن الاتنين تبع المكتب: بيانات قديمة ممكن يكون فيها قضية على موكل تاني
  if (!allowDeleted && caseRow && cl && caseRow.client_id && Number(caseRow.client_id) !== cl) {
    return 'القضية دي مش تبع الموكل ده';
  }
  return null;
}

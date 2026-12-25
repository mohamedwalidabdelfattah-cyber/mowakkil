// worker/lib/org.js
// نوع الحساب: مكتب محاماة / محامي حر (firm — الافتراضي لكل الحسابات القديمة) أو شركة (company)
export const ORG_TYPES = ['firm', 'company'];
export const ORG_SIZES = ['solo', 'team', 'large'];
export const SECTORS = ['real_estate', 'construction', 'industry', 'finance', 'other'];
export const ENTITY_TYPES = ['parent', 'subsidiary', 'department', 'external'];

export const normalizeOrgType = v => (v === 'company' ? 'company' : 'firm');
export const normalizeOrgSize = v => (ORG_SIZES.includes(v) ? v : null);
export const normalizeSector = v => (SECTORS.includes(v) ? v : null);
export const normalizeEntityType = v => (ENTITY_TYPES.includes(v) ? v : null);

/** نوع حساب المكتب (لو الإعدادات مش موجودة أو العمود لسه مش موجود → مكتب) */
export async function officeOrg(env, officeId) {
  try {
    const r = await env.DB.prepare('SELECT org_type, org_size, sector FROM office_settings WHERE office_id = ?').bind(officeId).first();
    return { type: normalizeOrgType(r?.org_type), size: normalizeOrgSize(r?.org_size), sector: normalizeSector(r?.sector) };
  } catch {
    return { type: 'firm', size: null, sector: null };
  }
}

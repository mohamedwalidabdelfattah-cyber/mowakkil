import { describe, it, expect } from 'vitest';
import { saPermFor, saCan, cleanPermissions, officeScope, maskContact } from '../worker/lib/sa-permissions.js';

const owner = { isOwner: true, role: 'owner', admin_id: 1, perms: [] };
const tele = { isOwner: false, role: 'staff', admin_id: 7, perms: ['followup.send'] };

describe('super-admin staff permissions', () => {
  it('unknown routes are owner-only', () => {
    expect(saPermFor('POST', '/api/superadmin/something-new')).toBe('owner');
    expect(saCan(tele, saPermFor('POST', '/api/superadmin/something-new'))).toBe(false);
    expect(saCan(owner, saPermFor('POST', '/api/superadmin/something-new'))).toBe(true);
  });
  it('staff cannot manage team, delete offices, or see money', () => {
    for (const [m, p] of [['GET', '/api/superadmin/team'], ['POST', '/api/superadmin/team'], ['PATCH', '/api/superadmin/team/3'],
      ['DELETE', '/api/superadmin/offices/5'], ['GET', '/api/superadmin/stats'], ['POST', '/api/superadmin/payment-requests/2/approve'],
      ['GET', '/api/superadmin/offices/export'], ['POST', '/api/superadmin/work/assign'], ['POST', '/api/superadmin/team/3/reassign']]) {
      expect(saCan(tele, saPermFor(m, p)), `${m} ${p}`).toBe(false);
    }
  });
  it('staff can do their own work', () => {
    for (const [m, p] of [['GET', '/api/superadmin/work/tasks'], ['POST', '/api/superadmin/work/contacts'], ['GET', '/api/superadmin/crm'],
      ['GET', '/api/superadmin/followups'], ['POST', '/api/superadmin/followups/4/sent']]) {
      expect(saCan(tele, saPermFor(m, p)), `${m} ${p}`).toBe(true);
    }
  });
  it('drops unknown permission keys', () => {
    expect(cleanPermissions(['followup.send', 'admin.all', 'followup.send'])).toEqual(['followup.send']);
  });
  it('scopes offices and hides contact data for unassigned offices', () => {
    expect(officeScope(tele).binds).toEqual([7]);
    expect(officeScope(owner).sql).toBe('');
    expect(maskContact(tele, { owner_phone: '010', owner_email: 'a@b' }, 9).owner_phone).toBe(null);
    expect(maskContact(tele, { owner_phone: '010' }, 7).owner_phone).toBe('010');
  });
});

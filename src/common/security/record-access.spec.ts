import { Reflector } from '@nestjs/core';
import { PERMISSIONS } from '../constants/permissions';
import { PermissionsGuard } from '../guards/permissions.guard';
import { runWithTenant } from '../tenancy/tenant-context';
import { RolesService } from '../../roles/roles.service';
import { hasCompanyRecordAccess } from './record-access';

describe('company record scope', () => {
  it('requires an explicit record permission, independent of role name or platform flag', () => {
    expect(
      hasCompanyRecordAccess({ permissions: [PERMISSIONS.RECORD_ACCESS_ALL] }),
    ).toBe(true);
    expect(
      hasCompanyRecordAccess({ permissions: [PERMISSIONS.LEAD_VIEW] }),
    ).toBe(false);
    expect(
      hasCompanyRecordAccess({
        roleName: 'Tenant Admin',
        isSuperAdmin: true,
      } as any),
    ).toBe(false);
    expect(hasCompanyRecordAccess(undefined)).toBe(false);
    expect(
      hasCompanyRecordAccess({ permissions: 'record.access_all' } as any),
    ).toBe(false);
  });

  it('retains legacy wildcard record scope without creating new wildcard roles', () => {
    expect(hasCompanyRecordAccess({ permissions: ['*'] })).toBe(true);
  });

  it('seeds company record access for tenant admins but not managers or members', async () => {
    const updateOne = jest.fn().mockResolvedValue({});
    const roles = {
      updateOne,
      find: () => ({ lean: () => ({ exec: async () => [] }) }),
    };
    const service = new RolesService(
      roles as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
    );
    await runWithTenant({ tenantId: '65a000000000000000000001' }, () =>
      service.initializeTenantRoles('65a000000000000000000001'),
    );
    for (const [filter, update] of updateOne.mock.calls as any[]) {
      const permissions = update.$addToSet.permissions.$each;
      expect(permissions.includes(PERMISSIONS.RECORD_ACCESS_ALL)).toBe(
        filter.code === 'TENANT_ADMIN',
      );
      expect(permissions).not.toContain('*');
    }
  });

  it('does not bypass module action permissions', async () => {
    const reflector = { getAllAndOverride: () => [PERMISSIONS.LEAD_UPDATE] };
    const guard = new PermissionsGuard(reflector as unknown as Reflector);
    const context = (permissions: string[]) => ({
      getHandler: () => ({}),
      getClass: () => ({}),
      switchToHttp: () => ({ getRequest: () => ({ user: { permissions } }) }),
    });
    expect(
      await guard.canActivate(context([PERMISSIONS.RECORD_ACCESS_ALL]) as any),
    ).toBe(false);
    expect(
      await guard.canActivate(
        context([
          PERMISSIONS.RECORD_ACCESS_ALL,
          PERMISSIONS.LEAD_UPDATE,
        ]) as any,
      ),
    ).toBe(true);
  });
});

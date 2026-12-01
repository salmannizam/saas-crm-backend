import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { Types } from 'mongoose';
import { MembershipsService } from './memberships.service';

describe('MembershipsService tenant security', () => {
  const accountId = new Types.ObjectId();
  const tenantA = new Types.ObjectId();
  const tenantB = new Types.ObjectId();
  const membershipA = new Types.ObjectId();
  const membershipB = new Types.ObjectId();
  const tenants = new Map<string, any>();
  const memberships: any[] = [];
  let service: MembershipsService;

  beforeEach(() => {
    tenants.clear();
    memberships.splice(0);
    tenants.set(String(tenantA), {
      _id: tenantA,
      ownerAccountId: new Types.ObjectId(),
      status: 'active',
    });
    tenants.set(String(tenantB), {
      _id: tenantB,
      ownerAccountId: new Types.ObjectId(),
      status: 'active',
    });
    memberships.push(
      {
        _id: membershipA,
        tenantId: tenantA,
        accountId,
        status: 'active',
        isOwner: false,
        roleId: new Types.ObjectId(),
      },
      {
        _id: membershipB,
        tenantId: tenantB,
        accountId,
        status: 'active',
        isOwner: false,
        roleId: new Types.ObjectId(),
      },
    );
    const tenantModel = {
      findById: (id: string) => ({
        exec: async () => tenants.get(String(id)) || null,
      }),
    };
    const membershipModel = {
      findOne: (filter: any) => ({
        exec: async () =>
          memberships.find((item) =>
            Object.entries(filter).every(
              ([key, value]) => String(item[key]) === String(value),
            ),
          ) || null,
      }),
      exists: (filter: any) => ({
        then: (resolve: (value: any) => void) =>
          resolve(
            memberships.some((item) =>
              Object.entries(filter).every(
                ([key, value]) => String(item[key]) === String(value),
              ),
            )
              ? { _id: membershipA }
              : null,
          ),
      }),
    };
    service = new MembershipsService(
      membershipModel as any,
      {} as any,
      tenantModel as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
    );
  });

  it('resolves the same account to distinct, tenant-specific memberships', async () => {
    const contextA = await service.resolveTenantContext(
      String(accountId),
      String(tenantA),
    );
    const contextB = await service.resolveTenantContext(
      String(accountId),
      String(tenantB),
    );
    expect(contextA).toMatchObject({
      tenantId: String(tenantA),
      membershipId: String(membershipA),
    });
    expect(contextB).toMatchObject({
      tenantId: String(tenantB),
      membershipId: String(membershipB),
    });
  });

  it('does not reveal another tenant to an account without active membership', async () => {
    memberships.splice(0);
    try {
      await service.resolveTenantContext(
        String(new Types.ObjectId()),
        String(tenantA),
      );
      throw new Error('expected tenant access to fail');
    } catch (error) {
      expect(error).toBeInstanceOf(NotFoundException);
      expect((error as NotFoundException).getResponse()).toMatchObject({
        code: 'TENANT_ACCESS_DENIED',
        message: 'Company unavailable',
      });
    }
  });

  it('reports suspension only to an account with active tenant access', async () => {
    tenants.set(String(tenantA), {
      _id: tenantA,
      ownerAccountId: new Types.ObjectId(),
      status: 'suspended',
    });
    try {
      await service.resolveTenantContext(String(accountId), String(tenantA));
      throw new Error('expected suspended tenant access to fail');
    } catch (error) {
      expect(error).toBeInstanceOf(ForbiddenException);
      expect((error as ForbiddenException).getResponse()).toMatchObject({
        code: 'TENANT_SUSPENDED',
      });
    }
  });

  it('rejects invitation acceptance when the signed-in account email differs', async () => {
    const token = 'a'.repeat(64);
    (service as any).invitationModel = {
      findOne: () => ({
        select: () => ({
          exec: async () => ({
            email: 'invited@example.com',
            status: 'pending',
            expiresAt: new Date(Date.now() + 60_000),
          }),
        }),
      }),
    };
    (service as any).accountModel = {
      findById: () => ({
        exec: async () => ({
          _id: accountId,
          email: 'different@example.com',
          status: 'active',
        }),
      }),
    };
    await expect(
      service.acceptInvitation(token, String(accountId)),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
});

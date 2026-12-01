import { afterTenantCommit, tenantWrite } from './tenant-write';

describe('tenant quota transactions', () => {
  it('runs external work only after a successful commit', async () => {
    const events: string[] = [];
    const tenants: any = {
      updateOne: async () => ({ matchedCount: 1 }),
      db: {
        transaction: async (work: () => Promise<unknown>) => {
          const result = await work();
          events.push('commit');
          return result;
        },
      },
    };
    await tenantWrite(tenants, 'company', async () => {
      events.push('write');
      await afterTenantCommit(async () => {
        events.push('email');
      });
    });
    expect(events).toEqual(['write', 'commit', 'email']);
  });
  it('discards external work on rollback', async () => {
    const external = jest.fn();
    const tenants: any = {
      updateOne: async () => ({ matchedCount: 1 }),
      db: { transaction: async (work: () => Promise<unknown>) => work() },
    };
    await expect(
      tenantWrite(tenants, 'company', async () => {
        await afterTenantCommit(external);
        throw new Error('quota exceeded');
      }),
    ).rejects.toThrow('quota exceeded');
    expect(external).not.toHaveBeenCalled();
  });
  it('keeps normal writes limited to active tenants, while billing can settle suspended tenants', async () => {
    const updateOne = jest.fn(async (_filter: any, _update: any) => ({
      matchedCount: 1,
    }));
    const tenants: any = {
      updateOne,
      db: { transaction: async (work: () => Promise<unknown>) => work() },
    };
    await tenantWrite(tenants, 'company', async () => undefined);
    expect(updateOne.mock.calls[0][0]).toEqual({
      _id: 'company',
      status: 'active',
    });
    await tenantWrite(tenants, 'company', async () => undefined, true);
    expect(updateOne.mock.calls[1][0]).toEqual({ _id: 'company' });
  });
});

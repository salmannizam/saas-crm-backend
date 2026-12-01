import { NotificationsService } from './notifications.service';
import { runWithTenant } from '../common/tenancy/tenant-context';

describe('Notifications ownership and delivery', () => {
  const tenantId = '65a000000000000000000001';
  const userId = '65a000000000000000000002';
  const id = '65a000000000000000000003';
  const run = (work: () => any) => runWithTenant({ tenantId }, work);
  it('requires company context for every read', async () => {
    const service = new NotificationsService({} as any, {} as any);
    await expect(service.findMyNotifications(userId)).rejects.toThrow(
      'Company context',
    );
  });
  it('uses an atomic ownership and tenant filter when marking read', async () => {
    const findOneAndUpdate = jest.fn(() => ({
      exec: async () => ({ _id: id }),
    }));
    const service = new NotificationsService(
      { findOneAndUpdate } as any,
      {} as any,
    );
    await run(() => service.markAsRead(id, userId));
    const filter = (findOneAndUpdate.mock.calls as any)[0][0];
    expect(String(filter.tenantId)).toBe(tenantId);
    expect(String(filter.userId)).toBe(userId);
    expect(String(filter._id)).toBe(id);
    expect(filter.$or[0].expiresAt.$gt).toBeInstanceOf(Date);
  });
  it('does not update another recipient notification', async () => {
    const service = new NotificationsService(
      { findOneAndUpdate: () => ({ exec: async () => null }) } as any,
      {} as any,
    );
    await expect(run(() => service.markAsRead(id, userId))).rejects.toThrow(
      'not found',
    );
  });
  it('rejects invalid IDs before querying the database', async () => {
    const service = new NotificationsService({} as any, {} as any);
    await expect(
      run(() => service.markAsRead('undefined', userId)),
    ).rejects.toThrow('Invalid notification');
  });
  it('rejects recipients from another company before creating notifications', async () => {
    const insertMany = jest.fn();
    const service = new NotificationsService(
      { insertMany } as any,
      { countDocuments: async () => 0 } as any,
    );
    await expect(
      run(() =>
        service.create({ userId, title: 'Notice', message: 'Message' }),
      ),
    ).rejects.toThrow('active user in this company');
    expect(insertMany).not.toHaveBeenCalled();
  });
  it('rejects external and protocol-relative redirect URLs', async () => {
    const service = new NotificationsService({} as any, {} as any);
    for (const redirectUrl of [
      'https://example.com',
      '//example.com',
      '/\\example.com',
      'javascript:alert(1)',
    ])
      await expect(
        run(() =>
          service.create({
            userId,
            title: 'Notice',
            message: 'Message',
            redirectUrl,
          }),
        ),
      ).rejects.toThrow('workspace page');
  });
  it('creates only one notification for duplicate recipients and includes tenant and expiry', async () => {
    const insertMany = jest.fn(async (rows: any[]) => rows);
    const service = new NotificationsService(
      { insertMany } as any,
      { countDocuments: async () => 1 } as any,
    );
    const result = await run(() =>
      service.createBulk([userId, userId], {
        title: ' Notice ',
        message: ' Message ',
        redirectUrl: `/tasks/${id}`,
      }),
    );
    expect(result.data).toHaveLength(1);
    expect(result.data[0].title).toBe('Notice');
    expect(String((result.data[0] as any).tenantId)).toBe(tenantId);
    expect(result.data[0].expiresAt).toBeInstanceOf(Date);
  });
  it('marks all notifications with a single scoped update', async () => {
    const updateMany = jest.fn(async () => ({ modifiedCount: 27 }));
    const service = new NotificationsService({ updateMany } as any, {} as any);
    await run(() => service.markAllAsRead(userId));
    expect(updateMany).toHaveBeenCalledTimes(1);
    const filter = (updateMany.mock.calls as any)[0][0];
    expect(String(filter.tenantId)).toBe(tenantId);
    expect(filter.isRead).toBe(false);
  });
});

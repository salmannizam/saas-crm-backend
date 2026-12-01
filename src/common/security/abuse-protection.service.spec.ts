import {
  AbuseProtectionService,
  rateLimitIp,
} from './abuse-protection.service';
import { GlobalRequestGuard } from './global-request.guard';
import { SecurityAuditService } from './security-audit.service';
import { PlatformAdminGuard } from '../../platform/platform.guard';

describe('Abuse limits and audit redaction', () => {
  const original = process.env.RATE_LIMIT_HASH_SECRET;
  beforeEach(() => {
    process.env.RATE_LIMIT_HASH_SECRET = 'test-only-ratelimit-key';
  });
  afterEach(() => {
    if (original === undefined) delete process.env.RATE_LIMIT_HASH_SECRET;
    else process.env.RATE_LIMIT_HASH_SECRET = original;
  });
  it('allows only the configured number of concurrent requests and stores hashed subjects', async () => {
    const counts = new Map<string, number>();
    const limits: any = {
      findOneAndUpdate: (filter: any) => ({
        lean: () => ({
          exec: async () => {
            const hits = (counts.get(filter.bucketKey) || 0) + 1;
            counts.set(filter.bucketKey, hits);
            return { hits };
          },
        }),
      }),
    };
    const service = new AbuseProtectionService(limits);
    const outcomes = await Promise.allSettled(
      Array.from({ length: 12 }, () =>
        service.consume('login', 'private@example.com', 5, 60000),
      ),
    );
    expect(
      outcomes.filter((result) => result.status === 'fulfilled'),
    ).toHaveLength(5);
    const rejected = outcomes.find(
      (result) => result.status === 'rejected',
    ) as PromiseRejectedResult;
    expect(rejected.reason.getStatus()).toBe(429);
    expect(rejected.reason.getResponse().retryAfter).toBeGreaterThan(0);
    expect([...counts.keys()][0]).toMatch(/^[a-f0-9]{64}$/);
  });
  it('handles a concurrent first-insert duplicate without bypassing the limit', async () => {
    const exec = jest
      .fn()
      .mockRejectedValueOnce({ code: 11000 })
      .mockResolvedValueOnce({ hits: 2 });
    const service = new AbuseProtectionService({
      findOneAndUpdate: () => ({ lean: () => ({ exec }) }),
    } as any);
    await expect(
      service.consume('scope', 'subject', 1, 60000),
    ).rejects.toMatchObject({ status: 429 });
    expect(exec).toHaveBeenCalledTimes(2);
  });
  it('groups IPv6 privacy addresses in their /64 and normalizes IPv4 mapped addresses', () => {
    expect(rateLimitIp('::ffff:192.0.2.4')).toBe('192.0.2.4');
    expect(rateLimitIp('2001:0db8:0001:0002::1')).toBe(
      rateLimitIp('2001:db8:1:2:aaaa:bbbb:cccc:dddd'),
    );
    expect(rateLimitIp('::1')).toBe('0:0:0:0::/64');
  });
  it('limits all API writes, login IPs and identifiers', async () => {
    const consume = jest.fn();
    const guard = new GlobalRequestGuard({ consume } as any);
    await guard.canActivate({
      switchToHttp: () => ({
        getRequest: () => ({
          ip: '192.0.2.1',
          method: 'POST',
          route: { path: '/api/v1/auth/login' },
          body: { email: ' Test@Example.com ' },
        }),
      }),
    } as any);
    expect(consume.mock.calls).toEqual(
      expect.arrayContaining([
        ['http:ip', '192.0.2.1', 600, 60000],
        ['http:writes:ip', '192.0.2.1', 120, 60000],
        ['auth:minute:/api/v1/auth/login', '192.0.2.1', 5, 60000],
        ['auth:identifier:/api/v1/auth/login', 'test@example.com', 10, 60000],
      ]),
    );
  });
  it('leaves liveness available without database access', async () => {
    const consume = jest.fn();
    const guard = new GlobalRequestGuard({ consume } as any);
    await expect(
      guard.canActivate({
        switchToHttp: () => ({
          getRequest: () => ({
            method: 'GET',
            route: { path: '/api/v1/health/live' },
          }),
        }),
      } as any),
    ).resolves.toBe(true);
    expect(consume).not.toHaveBeenCalled();
  });
  it('budgets both email recipients and tenants, including worker retries', async () => {
    const service = new AbuseProtectionService({} as any);
    const consume = jest.spyOn(service, 'consume').mockResolvedValue(undefined);
    await service.securityEmail('X@EXAMPLE.COM');
    await service.crmEmail('X@example.com', 'tenant', 'actor');
    await service.emailDelivery('tenant');
    expect(consume).toHaveBeenCalledWith(
      'security-email:recipient:minute',
      'x@example.com',
      1,
      60000,
    );
    expect(consume).toHaveBeenCalledWith(
      'crm-email:tenant:day',
      'tenant',
      1000,
      86400000,
    );
    expect(consume).toHaveBeenCalledWith(
      'email-delivery:platform',
      'platform',
      300,
      60000,
    );
  });
  it('records actor and IP without credentials, tokens or untrusted resource names', async () => {
    const create = jest.fn();
    const service = new SecurityAuditService({ create } as any);
    await service.recordRequest(
      {
        method: 'POST',
        route: { path: '/api/v1/auth/login' },
        ip: '192.0.2.1',
        securityAccountId: '65a000000000000000000001',
        headers: { authorization: 'secret-token', 'user-agent': 'test' },
        body: { password: 'secret-password' },
        params: { token: 'secret-reset-token' },
      },
      201,
      'request-id',
    );
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        accountId: '65a000000000000000000001',
        ipAddress: '192.0.2.1',
        resourceIds: {},
        expiresAt: expect.any(Date),
      }),
    );
    expect(JSON.stringify(create.mock.calls)).not.toContain('secret-');
  });
  it('requires platform admin for gateway and security controls', () => {
    const guard = new PlatformAdminGuard();
    for (const role of ['support_agent', 'billing_admin', undefined])
      expect(() =>
        guard.canActivate({
          switchToHttp: () => ({
            getRequest: () => ({ platformStaff: { role } }),
          }),
        } as any),
      ).toThrow();
    expect(
      guard.canActivate({
        switchToHttp: () => ({
          getRequest: () => ({ platformStaff: { role: 'platform_admin' } }),
        }),
      } as any),
    ).toBe(true);
  });
});

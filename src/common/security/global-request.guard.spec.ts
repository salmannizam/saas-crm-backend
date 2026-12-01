import { GlobalRequestGuard } from './global-request.guard';

describe('GlobalRequestGuard health probes', () => {
  const contextFor = (path: string, method = 'GET') =>
    ({
      switchToHttp: () => ({
        getRequest: () => ({
          method,
          baseUrl: '/api/v1',
          route: { path },
          ip: '127.0.0.1',
        }),
      }),
    }) as any;

  it.each(['/health/live', '/health/ready'])(
    'lets %s reach its controller when rate-limit storage is unavailable',
    async (path) => {
      const abuse = {
        consume: jest.fn().mockRejectedValue(new Error('database unavailable')),
      };
      await expect(
        new GlobalRequestGuard(abuse as any).canActivate(contextFor(path)),
      ).resolves.toBe(true);
      expect(abuse.consume).not.toHaveBeenCalled();
    },
  );

  it('continues to rate-limit non-probe requests', async () => {
    const abuse = { consume: jest.fn().mockResolvedValue(undefined) };
    await expect(
      new GlobalRequestGuard(abuse as any).canActivate(contextFor('/leads')),
    ).resolves.toBe(true);
    expect(abuse.consume).toHaveBeenCalled();
  });
});

import { HealthController } from './health.controller';
import { HttpException } from '@nestjs/common';

describe('Production readiness workers', () => {
  const original = process.env.NODE_ENV;
  beforeEach(() => {
    process.env.NODE_ENV = 'production';
  });
  afterAll(() => {
    if (original === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = original;
  });
  function fixture(workers = 1, paused = false) {
    const queue = () => ({
      client: Promise.resolve({ ping: async () => 'PONG' }),
      getJobCounts: async () => ({
        waiting: 0,
        active: 0,
        failed: 0,
        delayed: 0,
      }),
      getWorkersCount: async () => workers,
      isPaused: async () => paused,
    });
    return new HealthController(
      { db: { admin: () => ({ ping: async () => ({ ok: 1 }) }) } } as any,
      queue() as any,
      queue() as any,
      queue() as any,
      queue() as any,
      { check: async () => undefined } as any,
      { isConfigured: async () => true } as any,
    );
  }
  it('reports required worker counts without worker addresses', async () => {
    const result = await fixture().ready();
    expect(result.success).toBe(true);
    const check = result.dependencies.queues;
    if (!('queues' in check)) throw new Error('Queue metrics are required');
    const queues = check.queues as any[];
    expect(
      queues.filter((row) => row.workersRequired).map((row) => row.queue),
    ).toEqual(['emails', 'billing', 'task-reminders']);
    expect(JSON.stringify(result)).not.toContain('addr');
  });
  it('rejects readiness when required consumers are absent', async () => {
    await expect(fixture(0).ready()).rejects.toBeInstanceOf(HttpException);
  });
  it('rejects readiness when required queues are paused', async () => {
    await expect(fixture(1, true).ready()).rejects.toMatchObject({
      status: 503,
    });
  });
});

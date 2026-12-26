import { afterEach, describe, expect, it, vi } from 'vitest';
import { createReadinessChecker, type ReadinessChecks } from '../../src/health/readiness';
import { beginShutdown, resetShutdownStateForTests } from '../../src/health/shutdown';

afterEach(() => {
  resetShutdownStateForTests();
});

function checks(overrides: Partial<ReadinessChecks> = {}): ReadinessChecks {
  return {
    configuration: vi.fn(async () => {}),
    database: vi.fn(async () => {}),
    migrations: vi.fn(async () => {}),
    payments: vi.fn(async () => 'disabled' as const),
    objectStorage: vi.fn(async () => 'disabled' as const),
    notifications: vi.fn(() => 'listening' as const),
    ...overrides,
  };
}

describe('readiness checks', () => {
  it('fails readiness when Postgres is unreachable', async () => {
    const getReadiness = createReadinessChecker(checks({ database: async () => { throw new Error('db down'); } }));
    await expect(getReadiness()).resolves.toMatchObject({
      status: 'not_ready',
      checks: { database: 'failed' },
    });
  });

  it('fails readiness when migrations are not at the application version', async () => {
    const getReadiness = createReadinessChecker(checks({ migrations: async () => { throw new Error('migration pending'); } }));
    await expect(getReadiness()).resolves.toMatchObject({
      status: 'not_ready',
      checks: { migrations: 'pending' },
    });
  });

  it('keeps payment RPC failure visible without taking the API out of readiness', async () => {
    const getReadiness = createReadinessChecker(checks({ payments: async () => 'unavailable' }));
    await expect(getReadiness()).resolves.toMatchObject({
      status: 'ready',
      checks: { payments: 'unavailable' },
    });
  });

  it('reports object storage reachability without gating readiness (issue #367)', async () => {
    const getReadiness = createReadinessChecker(checks({ objectStorage: async () => 'unavailable' }));
    await expect(getReadiness()).resolves.toMatchObject({
      status: 'ready',
      checks: { objectStorage: 'unavailable' },
    });
  });

  it('caches the object storage probe with the other checks (issue #367)', async () => {
    const objectStorage = vi.fn(async () => 'reachable' as const);
    const getReadiness = createReadinessChecker(checks({ objectStorage }), 3_000);
    await getReadiness();
    await getReadiness();
    expect(objectStorage).toHaveBeenCalledTimes(1);
  });

  it('reports the notification fan-out listener state without gating readiness (issue #330)', async () => {
    const getReadiness = createReadinessChecker(checks({ notifications: () => 'reconnecting' }));
    await expect(getReadiness()).resolves.toMatchObject({
      status: 'ready',
      checks: { notifications: 'reconnecting' },
    });
  });

  it('caches the result briefly to avoid repeated database probes', async () => {
    const database = vi.fn(async () => {});
    const getReadiness = createReadinessChecker(checks({ database }), 3_000);
    await getReadiness();
    await getReadiness();
    expect(database).toHaveBeenCalledTimes(1);
  });

  it('reports not_ready with shutdown draining during shutdown and bypasses the cache (issue #546)', async () => {
    const database = vi.fn(async () => {});
    const getReadiness = createReadinessChecker(checks({ database }), 3_000);

    await expect(getReadiness()).resolves.toMatchObject({
      status: 'ready',
      checks: { shutdown: 'ok' },
    });

    beginShutdown();

    await expect(getReadiness()).resolves.toMatchObject({
      status: 'not_ready',
      checks: { shutdown: 'draining' },
    });
    // A second poll right after must also bypass the cache and keep reporting
    // draining, so the load balancer cannot see a stale ready result.
    await expect(getReadiness()).resolves.toMatchObject({
      status: 'not_ready',
      checks: { shutdown: 'draining' },
    });
    expect(database).toHaveBeenCalledTimes(3);
  });
});

import { describe, expect, it, vi } from 'vitest';

vi.mock('../../src/config', () => ({
  config: { jobs: { retentionPruneIntervalSeconds: 3600, labOrderExpirySweepIntervalSeconds: 3600 } },
}));
vi.mock('../../src/logger', () => ({
  logger: { info: vi.fn(), error: vi.fn() },
}));
vi.mock('../../src/modules/auth/services', () => ({ pruneLoginAttempts: vi.fn(async () => 0) }));
vi.mock('../../src/modules/audit/services', () => ({ pruneOldAccessLogs: vi.fn(async () => 0) }));
vi.mock('../../src/middleware/idempotency', () => ({ pruneIdempotencyKeys: vi.fn(async () => 0) }));

import { runRetentionPrunes } from '../../src/jobs/retention-prunes';
import { logger } from '../../src/logger';

describe('runRetentionPrunes (issue #453)', () => {
  it('runs every pruner and returns counts', async () => {
    const counts = await runRetentionPrunes([
      { name: 'a', run: async () => 2 },
      { name: 'b', run: async () => 0 },
    ]);
    expect(counts).toEqual({ a: 2, b: 0 });
  });

  it('isolates a failing pruner and logs the error type only, never the message', async () => {
    const counts = await runRetentionPrunes([
      {
        name: 'bad',
        run: async () => {
          throw new TypeError('secret patient detail in message');
        },
      },
      { name: 'good', run: async () => 3 },
    ]);
    expect(counts).toEqual({ bad: 0, good: 3 });
    const errorCalls = vi.mocked(logger.error).mock.calls.map((c) => String(c[0]));
    expect(errorCalls.some((line) => line.includes('bad prune failed: TypeError'))).toBe(true);
    expect(errorCalls.join('\n')).not.toContain('secret patient detail');
  });
});

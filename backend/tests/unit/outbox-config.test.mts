import { afterEach, describe, expect, it, vi } from 'vitest';

const ENV_KEYS = [
  'OUTBOX_BATCH_SIZE',
  'OUTBOX_MAX_ATTEMPTS',
  'OUTBOX_LEASE_MS',
  'OUTBOX_RETRY_BASE_MS',
  'OUTBOX_RETRY_MAX_MS',
  'OUTBOX_WORKER_INTERVAL_MS',
] as const;

const originalEnv: Record<string, string | undefined> = {};
for (const key of ENV_KEYS) originalEnv[key] = process.env[key];

afterEach(() => {
  for (const key of ENV_KEYS) {
    if (originalEnv[key] === undefined) delete process.env[key];
    else process.env[key] = originalEnv[key];
  }
  vi.resetModules();
});

async function loadOutboxConfig() {
  vi.resetModules();
  return import('../../src/config/sections/outbox.js');
}

describe('config.outbox', () => {
  it('defaults to the previous hard-coded values when no env vars are set', async () => {
    for (const key of ENV_KEYS) delete process.env[key];
    const { outbox } = await loadOutboxConfig();
    expect(outbox).toEqual({
      batchSize: 25,
      maxAttempts: 5,
      leaseMs: 60_000,
      retryBaseMs: 5_000,
      retryMaxMs: 60 * 60 * 1000,
      workerIntervalMs: 5_000,
      pendingBacklogMinutes: 10,
    });
  });

  it('reads valid overrides from the environment', async () => {
    process.env.OUTBOX_BATCH_SIZE = '10';
    process.env.OUTBOX_MAX_ATTEMPTS = '3';
    process.env.OUTBOX_LEASE_MS = '30000';
    process.env.OUTBOX_RETRY_BASE_MS = '1000';
    process.env.OUTBOX_RETRY_MAX_MS = '2000';
    process.env.OUTBOX_WORKER_INTERVAL_MS = '1000';
    const { outbox } = await loadOutboxConfig();
    expect(outbox).toEqual({
      batchSize: 10,
      maxAttempts: 3,
      leaseMs: 30_000,
      retryBaseMs: 1_000,
      retryMaxMs: 2_000,
      workerIntervalMs: 1_000,
      pendingBacklogMinutes: 10,
    });
  });

  it.each(ENV_KEYS)('fails startup when %s is not a positive integer', async (key) => {
    for (const k of ENV_KEYS) delete process.env[k];
    process.env[key] = '0';
    await expect(loadOutboxConfig()).rejects.toThrow(/must be a positive integer/);
  });

  it.each(ENV_KEYS)('fails startup when %s is not numeric', async (key) => {
    for (const k of ENV_KEYS) delete process.env[k];
    process.env[key] = 'nope';
    await expect(loadOutboxConfig()).rejects.toThrow(/must be a positive integer/);
  });

  it('fails startup when the retry base exceeds the retry max', async () => {
    for (const k of ENV_KEYS) delete process.env[k];
    process.env.OUTBOX_RETRY_BASE_MS = '5000';
    process.env.OUTBOX_RETRY_MAX_MS = '1000';
    await expect(loadOutboxConfig()).rejects.toThrow(/must not be greater than/);
  });
});

describe('retryDelay at configured bounds', () => {
  it(
    'backs off exponentially from the configured base and caps at the configured max',
    async () => {
      // outbox-events.ts constructs a PrismaClient on import (via
      // db/prisma-client.ts). It never connects just from being imported,
      // but that first import can be slow under full-suite worker
      // contention — hence the longer timeout, not a different assertion.
      const { outbox } = await import('../../src/config/sections/outbox.js');
      const { retryDelay } = await import('../../src/jobs/outbox-events.js');

      expect(retryDelay(1)).toBe(outbox.retryBaseMs);
      expect(retryDelay(2)).toBe(Math.min(outbox.retryBaseMs * 2, outbox.retryMaxMs));
      // A large attempt count must always be capped at the configured max.
      expect(retryDelay(50)).toBe(outbox.retryMaxMs);
    },
    30_000,
  );
});

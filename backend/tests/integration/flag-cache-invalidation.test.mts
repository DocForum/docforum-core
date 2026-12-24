// Issue #511: feature-flag cache invalidation across backend instances
// through Postgres LISTEN/NOTIFY, plus local invalidation, delete propagation,
// and reconnect recovery. Two app instances on one embedded Postgres with
// separate module graphs (`vi.resetModules()`), following the notification
// fan-out test.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import jwt from 'jsonwebtoken';
import { Client } from 'pg';
import EmbeddedPostgres from 'embedded-postgres';

const BACKEND_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const PORT = 5505;
const runId = Date.now();
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'docforum-flag-cache-pg-'));
const pg = new EmbeddedPostgres({
  databaseDir: dataDir,
  user: 'docforum',
  password: 'docforum',
  port: PORT,
  persistent: false,
});
const databaseUrl = `postgresql://docforum:docforum@localhost:${PORT}/docforum_flag_cache_test`;

process.env.NOTIFICATION_FANOUT_DRIVER = 'pg';
process.env.NOTIFICATION_FANOUT_RECONNECT_MIN_MS = '300';
process.env.NOTIFICATION_FANOUT_RECONNECT_MAX_MS = '600';
// Deliberately long: a cache hit without NOTIFY (or reconnect invalidation)
// would stay stale well past the test timeout.
process.env.FEATURE_FLAG_CACHE_TTL_SECONDS = '60';

type AppModule = typeof import('../../src/app.js');
type FlagsModule = typeof import('../../src/modules/flags/services/index.js');
type CacheModule = typeof import('../../src/modules/flags/cache-invalidation.js');
type DbModule = typeof import('../../src/db/prisma-client.js');

interface Instance {
  name: string;
  server: http.Server;
  baseUrl: string;
  flags: FlagsModule;
  cache: CacheModule;
  db: DbModule;
  stopFlagInvalidation: () => Promise<void>;
}

async function waitFor<T>(probe: () => T | Promise<T | undefined | false>, timeoutMs = 10_000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await probe();
    if (value) return value;
    if (Date.now() > deadline) throw new Error('waitFor: timed out');
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

describe('cross-instance feature-flag cache invalidation (issue #511)', () => {
  let a: Instance;
  let b: Instance;
  let adminToken: string;
  let patientUserId: string;
  let patientToken: string;
  let observer: Client;
  const rawNotifies: string[] = [];

  async function bootInstance(name: string): Promise<Instance> {
    const appModule: AppModule = await import('../../src/app.js');
    const flags: FlagsModule = await import('../../src/modules/flags/services/index.js');
    const cache: CacheModule = await import('../../src/modules/flags/cache-invalidation.js');
    const db: DbModule = await import('../../src/db/prisma-client.js');
    const stopFlagInvalidation = flags.startFlagCacheInvalidation();
    const server = appModule.createApp().listen(0);
    await new Promise<void>((resolve) => server.once('listening', () => resolve()));
    const { port } = server.address() as AddressInfo;
    return { name, server, baseUrl: `http://127.0.0.1:${port}`, flags, cache, db, stopFlagInvalidation };
  }

  async function flagsFor(instance: Instance, token: string): Promise<Record<string, boolean>> {
    const res = await fetch(`${instance.baseUrl}/me/flags`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(res.status).toBe(200);
    return ((await res.json()) as { flags: Record<string, boolean> }).flags;
  }

  function patchFlag(instance: Instance, key: string, body: object) {
    return fetch(`${instance.baseUrl}/admin/feature-flags/${key}`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${adminToken}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  }

  function deleteFlag(instance: Instance, key: string) {
    return fetch(`${instance.baseUrl}/admin/feature-flags/${key}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
  }

  beforeAll(async () => {
    await pg.initialise();
    await pg.start();
    await pg.createDatabase('docforum_flag_cache_test');
    execFileSync('npx', ['prisma', 'migrate', 'deploy'], {
      cwd: BACKEND_ROOT,
      env: { ...process.env, DATABASE_URL: databaseUrl },
      stdio: 'pipe',
    });
    process.env.DATABASE_URL = databaseUrl;

    a = await bootInstance('A');
    vi.resetModules();
    b = await bootInstance('B');

    const adminUser = await a.db.prisma.user.create({
      data: { email: `flag-cache-admin-${runId}@example.com`, passwordHash: 'unused', role: 'admin', emailVerifiedAt: new Date() },
    });
    const patientUser = await a.db.prisma.user.create({
      data: { email: `flag-cache-patient-${runId}@example.com`, passwordHash: 'unused', role: 'patient', emailVerifiedAt: new Date() },
    });
    adminToken = jwt.sign({ sub: adminUser.id, role: 'admin' }, 'test-access-secret', { expiresIn: '15m' });
    patientUserId = patientUser.id;
    patientToken = jwt.sign({ sub: patientUser.id, role: 'patient' }, 'test-access-secret', { expiresIn: '15m' });

    observer = new Client({ connectionString: databaseUrl });
    await observer.connect();
    observer.on('notification', (message) => {
      if (message.channel === a.cache.FEATURE_FLAG_CACHE_CHANNEL && message.payload) rawNotifies.push(message.payload);
    });
    await observer.query(`LISTEN "${a.cache.FEATURE_FLAG_CACHE_CHANNEL}"`);

    await waitFor(
      () => a.flags.getFlagCacheInvalidationState() === 'listening' && b.flags.getFlagCacheInvalidationState() === 'listening',
    );
  }, 180_000);

  afterAll(async () => {
    await observer?.end().catch(() => undefined);
    for (const instance of [a, b]) {
      if (!instance) continue;
      await instance.stopFlagInvalidation();
      instance.server.closeAllConnections();
      await new Promise((resolve) => instance.server.close(resolve));
      await instance.db.prisma.$disconnect();
    }
    await pg.stop();
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  it('runs two genuinely separate instances with their own listeners and Prisma clients', () => {
    expect(b.flags).not.toBe(a.flags);
    expect(b.db.prisma).not.toBe(a.db.prisma);
    expect(a.flags.getFlagCacheInvalidationState()).toBe('listening');
    expect(b.flags.getFlagCacheInvalidationState()).toBe('listening');
  });

  it('an update on A reaches B through NOTIFY while its 60s cache TTL is still fresh', async () => {
    // Warm both caches before the change.
    expect((await flagsFor(a, patientToken))['demo.remote']).toBeUndefined();
    expect((await flagsFor(b, patientToken))['demo.remote']).toBeUndefined();
    rawNotifies.length = 0;

    const res = await patchFlag(a, 'demo.remote', { enabled: true, rolloutPercent: 100 });
    expect(res.status).toBe(200);

    await waitFor(() => rawNotifies.includes('demo.remote'));
    await waitFor(async () => (await flagsFor(b, patientToken))['demo.remote'] === true);
    // Local invalidation: A sees it at once too, still inside the TTL.
    expect((await flagsFor(a, patientToken))['demo.remote']).toBe(true);
  });

  it('deleting a flag on A clears the local cache and B cache through NOTIFY', async () => {
    expect((await patchFlag(a, 'demo.delete', { enabled: true, rolloutPercent: 100 })).status).toBe(200);
    await waitFor(async () => (await flagsFor(b, patientToken))['demo.delete'] === true);
    expect((await flagsFor(a, patientToken))['demo.delete']).toBe(true);
    rawNotifies.length = 0;

    const res = await deleteFlag(a, 'demo.delete');
    expect(res.status).toBe(204);
    expect((await flagsFor(a, patientToken))['demo.delete']).toBeUndefined();

    await waitFor(() => rawNotifies.includes('demo.delete'));
    await waitFor(async () => (await flagsFor(b, patientToken))['demo.delete'] === undefined);
    expect(await b.flags.isEnabled('demo.delete', { id: patientUserId, role: 'patient' })).toBe(false);
  });

  it('reconnects after the listener connection is killed and catches up changes missed while away', async () => {
    // Cache the false/absent value on B before taking its listener down.
    expect((await flagsFor(b, patientToken))['demo.missed']).toBeUndefined();

    const { rowCount } = await observer.query(
      `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE application_name = $1`,
      [a.cache.FEATURE_FLAG_LISTENER_APPLICATION_NAME],
    );
    expect(rowCount).toBe(2); // one flag listener per instance

    await waitFor(
      () => a.flags.getFlagCacheInvalidationState() !== 'listening' && b.flags.getFlagCacheInvalidationState() !== 'listening',
    );
    // Commit a change while both listeners are between connections; B's
    // notification is lost, so only reconnect invalidation can refresh it
    // before the 60s TTL.
    expect((await patchFlag(a, 'demo.missed', { enabled: true, rolloutPercent: 100 })).status).toBe(200);

    await waitFor(
      () => a.flags.getFlagCacheInvalidationState() === 'listening' && b.flags.getFlagCacheInvalidationState() === 'listening',
    );
    expect((await flagsFor(b, patientToken))['demo.missed']).toBe(true);
  });
});

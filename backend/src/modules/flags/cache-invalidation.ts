// Cross-instance feature-flag cache invalidation (Phase 8, issue #511).
//
// Flags are cached in memory per process. An admin change commits a
// `pg_notify` on this channel inside its transaction, so Postgres delivers it
// only after commit; every instance LISTENs on its own dedicated connection
// and drops its cache on receipt. The cache TTL remains the fallback for a
// missed notification.
//
// This is deliberately the flags module's own listener rather than a reuse of
// the notifications fan-out broker: the two have different payloads and
// delivery semantics (notifications deliver ids to SSE streams and resync on
// reconnect; flags only need to drop a cache). Only the generic dedicated
// connection helper in db/prisma-client is shared.
import type { Notification as PgNotification } from 'pg';
import { config } from '../../config';
import { createListenerConnection } from '../../db/prisma-client';
import { logger } from '../../logger';

/** The one channel every instance LISTENs on. A constant identifier. */
export const FEATURE_FLAG_CACHE_CHANNEL = 'docforum_feature_flags';
export const FEATURE_FLAG_LISTENER_APPLICATION_NAME = 'docforum-feature-flag-listener';

export type FlagCacheInvalidationState = 'local' | 'stopped' | 'connecting' | 'listening' | 'reconnecting';

/** The subset of node-postgres' Client the listener uses (tests can fake it). */
export interface FlagListenerClient {
  connect(): Promise<unknown>;
  query(sql: string): Promise<unknown>;
  end(): Promise<void>;
  on(event: 'notification', listener: (message: PgNotification) => void): unknown;
  on(event: 'error', listener: (error: Error) => void): unknown;
  on(event: 'end', listener: () => void): unknown;
  removeAllListeners(): unknown;
}

export interface FlagCacheInvalidationListenerOptions {
  createClient?: () => FlagListenerClient;
  reconnectMinMs?: number;
  reconnectMaxMs?: number;
  driver?: 'pg' | 'local';
}

/**
 * Postgres LISTEN listener that calls `onInvalidate` whenever a flag change
 * notification arrives. On any connection loss it reconnects with exponential
 * backoff; after a reconnect it invalidates once so changes committed while
 * disconnected are picked up immediately instead of waiting for the TTL.
 */
export class FlagCacheInvalidationListener {
  private readonly createClient: () => FlagListenerClient;
  private readonly reconnectMinMs: number;
  private readonly reconnectMaxMs: number;
  private readonly driver: 'pg' | 'local';

  private current: FlagListenerClient | null = null;
  private status: FlagCacheInvalidationState = 'stopped';
  private failures = 0;
  private everListened = false;
  private reconnectTimer: NodeJS.Timeout | undefined;
  private running = false;

  constructor(
    private readonly onInvalidate: () => void,
    options: FlagCacheInvalidationListenerOptions = {},
  ) {
    this.createClient =
      options.createClient ?? (() => createListenerConnection(FEATURE_FLAG_LISTENER_APPLICATION_NAME));
    this.reconnectMinMs = options.reconnectMinMs ?? 500;
    this.reconnectMaxMs = options.reconnectMaxMs ?? 30_000;
    this.driver = options.driver ?? config.notificationFanout.driver;
  }

  state(): FlagCacheInvalidationState {
    return this.status;
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    if (this.driver === 'local') {
      this.status = 'local';
      return;
    }
    void this.connect();
  }

  async stop(): Promise<void> {
    this.running = false;
    this.status = 'stopped';
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = undefined;
    const client = this.current;
    this.current = null;
    if (client) {
      client.removeAllListeners();
      client.on('error', () => undefined); // a late socket error must not crash the process
      await client.end().catch(() => undefined);
    }
  }

  private async connect(): Promise<void> {
    if (!this.running) return;
    this.status = this.everListened ? 'reconnecting' : 'connecting';
    const client = this.createClient();
    this.current = client;
    client.on('notification', (message) => this.onNotification(message));
    client.on('error', (error) => this.onLost(client, error));
    client.on('end', () => this.onLost(client));
    try {
      await client.connect();
      // The channel is a constant identifier, never built from input.
      await client.query(`LISTEN "${FEATURE_FLAG_CACHE_CHANNEL}"`);
    } catch (error) {
      this.onLost(client, error);
      return;
    }
    if (this.current !== client || !this.running) return; // lost or stopped meanwhile
    const reconnected = this.everListened;
    this.status = 'listening';
    this.everListened = true;
    this.failures = 0;
    if (reconnected) {
      logger.info('[flags] cache-invalidation listener reconnected');
      // A NOTIFY sent while we were away is gone; drop the cache now so the
      // next read reloads from the database rather than waiting for the TTL.
      this.onInvalidate();
    }
  }

  private onNotification(message: PgNotification): void {
    if (message.channel !== FEATURE_FLAG_CACHE_CHANNEL) return;
    this.onInvalidate();
  }

  /** Called at most once per client: tears it down and schedules a retry. */
  private onLost(client: FlagListenerClient, error?: unknown): void {
    if (this.current !== client) return; // already handled, or superseded
    this.current = null;
    client.removeAllListeners();
    client.on('error', () => undefined);
    void client.end().catch(() => undefined);
    if (!this.running) return;
    this.status = this.everListened ? 'reconnecting' : 'connecting';
    const delay = Math.min(this.reconnectMaxMs, this.reconnectMinMs * 2 ** this.failures);
    this.failures += 1;
    // Never log the error's connection details; the message is enough.
    logger.warn(
      { retryInMs: delay, reason: error instanceof Error ? error.message : 'connection ended' },
      '[flags] cache-invalidation listener lost its connection',
    );
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = undefined;
      void this.connect();
    }, delay);
    this.reconnectTimer.unref?.();
  }
}

export function createFlagCacheInvalidationListener(onInvalidate: () => void): FlagCacheInvalidationListener {
  return new FlagCacheInvalidationListener(onInvalidate, {
    createClient: () => createListenerConnection(FEATURE_FLAG_LISTENER_APPLICATION_NAME),
    reconnectMinMs: config.notificationFanout.reconnectMinMs,
    reconnectMaxMs: config.notificationFanout.reconnectMaxMs,
    driver: config.notificationFanout.driver,
  });
}

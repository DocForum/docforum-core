import { Prisma, PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { config } from '../config';
import { AsyncLocalStorage } from 'node:async_hooks';
import { Client as PgClient } from 'pg';
import { recordQuery } from './query-count';

export type RlsRequestContext = { userId: string; role: string };
const rlsContext = new AsyncLocalStorage<RlsRequestContext>();
const inRlsTransaction = new AsyncLocalStorage<boolean>();
const rlsBypassContext = new AsyncLocalStorage<boolean>();

/** Keep the authenticated identity available to protected Prisma operations. */
export function runWithRlsContext<T>(context: RlsRequestContext, callback: () => T): T {
  return rlsContext.run(context, callback);
}

/** Run trusted background work with the dedicated database bypass role. */
export function runWithRlsBypassContext<T>(callback: () => T): T {
  return rlsBypassContext.run(true, callback);
}

/** Run trusted maintenance work under the dedicated database bypass role. */
export async function withRlsBypass<T>(callback: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  return extendedClient.$transaction(async (tx) => {
    await tx.$executeRaw`SET LOCAL ROLE docforum_rls_bypass`;
    return inRlsTransaction.run(true, () => callback(tx as unknown as Prisma.TransactionClient));
  });
}

// Phase 8, issue #47: Prisma 7 dropped the Rust query engine — every client
// is now built on a driver adapter, and `new PrismaClient()` without one
// throws ("A driver adapter is required to connect to your database").
// PrismaPg wraps node-postgres, so the connection still comes from
// DATABASE_URL, exactly as it did through the v6 engine.
//
// Two settings below are deliberate, and both are about *behaviour parity*
// with Prisma 6 rather than new choices (see docs/adr/0006):
//   - connectionTimeoutMillis: node-pg defaults to no connect timeout (0),
//     where v6 waited 5s. Without this, a request against a wedged database
//     hangs indefinitely instead of failing fast after 5s.
//   - `ssl` is deliberately NOT passed. Render decides whether a given
//     DATABASE_URL uses TLS and expresses that in the URL itself; forcing an
//     `ssl` object here would break the internal (non-TLS) Render URL. The
//     v6→v7 certificate-validation change is a real deployment risk — if a
//     deploy logs `P1010: User was denied access on the database`, that is
//     it, and the documented remedy is `ssl: { rejectUnauthorized: false }`
//     (docs/adr/0003, docs/adr/0006).
const adapter = new PrismaPg({
  connectionString: config.databaseUrl,
  connectionTimeoutMillis: Number(process.env.DB_CONNECTION_TIMEOUT_MS ?? 5_000),
  max: Number(process.env.DB_POOL_MAX ?? 5),
  statement_timeout: Number(process.env.DB_STATEMENT_TIMEOUT_MS ?? 10_000),
});

// Patient-owned rows are protected by PostgreSQL RLS. The query extension
// batches the context setup and protected operation in one transaction. SET
// LOCAL semantics are provided by set_config(..., true), so pooled sessions
// cannot retain a previous request's identity.
// Single shared client for the whole process — Prisma's own guidance for
// a long-running server (as opposed to a new client per request/lambda).
// Issue #122: every model operation passes through one extension hook that
// increments the current request's counter (a no-op outside a measured
// request). Counting here rather than via `$on('query')` ties each query to
// the caller's async context deterministically, which is what makes the
// per-request count correct under parallel tests. A relation `include` is one
// operation and, with Prisma's default `join` strategy, one SQL statement, so
// a per-row query loop is exactly what this makes visible.
const extendedClient = new PrismaClient({ adapter }).$extends({
  query: {
    $allOperations({ args, query }) {
      recordQuery();
      return query(args);
    },
  },
});
const protectedDelegates = new Set<PropertyKey>(['appointment', 'paymentIntent', 'consultation']);

async function installRlsContext(
  tx: Prisma.TransactionClient,
  context: RlsRequestContext | undefined,
  bypass = false,
): Promise<void> {
  const useBypass = bypass || (!context && process.env.RLS_TEST_BYPASS === '1');
  const identity = context ?? { userId: '', role: 'anonymous' };
  if (useBypass) await tx.$executeRaw`SET LOCAL ROLE docforum_rls_bypass`;
  else await tx.$executeRaw`SET LOCAL ROLE docforum_app`;
  await tx.$executeRaw`SELECT set_config('app.current_user_id', ${identity.userId}, true), set_config('app.current_role', ${identity.role}, true)`;
}

// Set context once at the start of every request-owned interactive
// transaction. This keeps booking's conditional slot claim and appointment
// insert in their original transaction and avoids per-query overhead there.
export const prisma = new Proxy(extendedClient, {
  get(target, property, receiver) {
    if (protectedDelegates.has(property)) {
      const delegate = Reflect.get(target, property, receiver);
      return new Proxy(delegate, {
        get(model, operation, modelReceiver) {
          const method = Reflect.get(model, operation, modelReceiver);
          if (typeof method !== 'function') return method;
          return (...args: unknown[]) => {
            if (inRlsTransaction.getStore()) return method.apply(model, args);
            const context = rlsContext.getStore();
            const bypass = rlsBypassContext.getStore() === true;
            return target.$transaction(async (tx) => {
              await installRlsContext(tx as unknown as Prisma.TransactionClient, context, bypass);
              return inRlsTransaction.run(true, () => {
                const transactionDelegate = Reflect.get(tx, property) as Record<PropertyKey, (...input: unknown[]) => unknown>;
                return transactionDelegate[operation]!(...args);
              });
            });
          };
        },
      });
    }
    if (property !== '$transaction') return Reflect.get(target, property, receiver);
    return async (arg: unknown, options?: unknown) => {
      if (typeof arg !== 'function') return (target.$transaction as (a: unknown, o?: unknown) => Promise<unknown>)(arg, options);
      const context = rlsContext.getStore();
      const bypass = rlsBypassContext.getStore() === true;
      return target.$transaction(async (tx) => {
        await installRlsContext(tx as unknown as Prisma.TransactionClient, context, bypass);
        return inRlsTransaction.run(true, () => (arg as (tx: Prisma.TransactionClient) => unknown)(tx as unknown as Prisma.TransactionClient));
      }, options as never);
    };
  },
}) as unknown as PrismaClient;

/**
 * Issue #330: a dedicated node-postgres connection OUTSIDE Prisma's pool,
 * for LISTEN. A listening session must stay open and owned by one consumer;
 * borrowing a pooled connection would either pin it forever or lose the
 * subscription when the pool recycles it. Same DATABASE_URL and connect
 * timeout as the pool; keep-alive so a dead peer is noticed.
 */
export const NOTIFICATION_LISTENER_APPLICATION_NAME = 'docforum-notification-listener';

export function createListenerConnection(applicationName: string = NOTIFICATION_LISTENER_APPLICATION_NAME): PgClient {
  return new PgClient({
    connectionString: config.databaseUrl,
    connectionTimeoutMillis: Number(process.env.DB_CONNECTION_TIMEOUT_MS ?? 5_000),
    application_name: applicationName,
    keepAlive: true,
  });
}

// Lab-order expiry (Phase 4, issue #12 — batched in issue #348, with the
// refund trigger of issue #84).
//
// A lab order that was never fulfilled by its `expiresAt` moves
// `issued -> expired` through ONE conditional UPDATE per row (inside the
// lab-orders service, issue #313), and the `order.expired` outbox event plus
// an AuditEvent row are written in the SAME transaction. The
// payments worker therefore refunds exactly the orders whose expiry
// committed — a crashed job, a concurrent fulfilment, or a second process
// cannot refund an order that never expired, and cannot expire a fulfilled
// one (the `status: 'issued'` predicate is the guard).
//
// Batching uses a composite keyset cursor (`expiresAt`, `id`): each bounded
// batch is selected in the original oldest-first order, then each row keeps
// its own transaction and conditional UPDATE/event pair, so a racing sweeper
// cannot double-publish. A run that hits the cap leaves the remaining
// eligible rows for the next scheduled tick.
//
// Issue #313: expiresAt is set at issuance (issueLabOrder), so this job
// finds real candidates instead of rows with a NULL expiresAt.
//
// Prescriptions have no `expiresAt` column (ARCHITECTURE.md §4.5), so there is
// no prescription-expiry trigger here; that is a documented gap, not an
// omission hidden behind a generic "order" sweep.
import { prisma } from '../db/prisma-client';
import { config } from '../config';
import * as labOrdersService from '../modules/lab-orders/services';
import { SYSTEM_ACTOR } from '../modules/audit/services';
import { logger } from '../logger';
import { runBatchedSweep, type SweepLogger } from './expiry-sweeps';

type LabCursor = { expiresAt: Date; id: string };

export interface LabOrderExpirySweepOptions {
  /** Defaults to config.expirySweeps.batchSize. */
  batchSize?: number;
  logger?: SweepLogger;
}

/** Detailed sweep result, exported for tests and manual invocation. */
export async function runExpireUnfulfilledOrders(
  now: Date = new Date(),
  max: number = config.expirySweeps.maxPerRun,
  options: LabOrderExpirySweepOptions = {},
): Promise<{ expired: number; selected: number; skipped: number; batches: number; capHit: boolean }> {
  const sweep = await runBatchedSweep<
    { id: string; expiresAt: Date | null },
    LabCursor
  >({
    job: 'lab-order-expiry',
    batchSize: options.batchSize ?? config.expirySweeps.batchSize,
    maxPerRun: max,
    logger: options.logger ?? logger,
    selectBatch: (after, limit) =>
      prisma.labOrder.findMany({
        where: {
          status: 'issued',
          expiresAt: { not: null, lte: now },
          ...(after === null
            ? {}
            : {
                OR: [
                  { expiresAt: { gt: after.expiresAt } },
                  { expiresAt: after.expiresAt, id: { gt: after.id } },
                ],
              }),
        },
        orderBy: [{ expiresAt: 'asc' }, { id: 'asc' }],
        take: limit,
        select: { id: true, expiresAt: true },
      }),
    cursorFrom: (row) => ({ expiresAt: row.expiresAt as Date, id: row.id }),
    processBatch: async (rows) => {
      let expired = 0;
      for (const row of rows) {
        if (await labOrdersService.expireLabOrder(row.id, now, SYSTEM_ACTOR)) {
          expired += 1;
        }
      }
      return { expired, skipped: rows.length - expired };
    },
  });

  const reminded = await runRemindExpiringLabOrders(now, max, options);
  void reminded;

  return { expired: sweep.expired, selected: sweep.selected, skipped: sweep.skipped, batches: sweep.batches, capHit: sweep.capHit };
}

const MS_PER_DAY = 24 * 60 * 60 * 1000;

/** Issue #543: remind patients once before an issued lab order expires. */
export async function runRemindExpiringLabOrders(
  now: Date = new Date(),
  max: number = config.expirySweeps.maxPerRun,
  options: LabOrderExpirySweepOptions = {},
): Promise<{ reminded: number; selected: number; skipped: number; batches: number; capHit: boolean }> {
  const routineCutoff = new Date(now.getTime() + config.labOrders.routineReminderDays * MS_PER_DAY);
  const urgentCutoff = new Date(now.getTime() + config.labOrders.urgentReminderDays * MS_PER_DAY);

  const sweep = await runBatchedSweep<{ id: string; expiresAt: Date | null }, LabCursor>({
    job: 'lab-order-expiry-reminder',
    batchSize: options.batchSize ?? config.expirySweeps.batchSize,
    maxPerRun: max,
    logger: options.logger ?? logger,
    selectBatch: (after, limit) =>
      prisma.labOrder.findMany({
        where: {
          status: 'issued',
          expiryReminderSentAt: null,
          OR: [
            { urgency: 'routine', expiresAt: { gt: now, lte: routineCutoff } },
            { urgency: 'urgent', expiresAt: { gt: now, lte: urgentCutoff } },
          ],
          ...(after === null
            ? {}
            : {
                AND: [
                  {
                    OR: [
                      { expiresAt: { gt: after.expiresAt } },
                      { expiresAt: after.expiresAt, id: { gt: after.id } },
                    ],
                  },
                ],
              }),
        },
        orderBy: [{ expiresAt: 'asc' }, { id: 'asc' }],
        take: limit,
        select: { id: true, expiresAt: true },
      }),
    cursorFrom: (row) => ({ expiresAt: row.expiresAt as Date, id: row.id }),
    processBatch: async (rows) => {
      let reminded = 0;
      for (const row of rows) {
        if (await labOrdersService.remindLabOrderExpiry(row.id, now, SYSTEM_ACTOR)) {
          reminded += 1;
        }
      }
      return { expired: reminded, skipped: rows.length - reminded };
    },
  });

  return {
    reminded: sweep.expired,
    selected: sweep.selected,
    skipped: sweep.skipped,
    batches: sweep.batches,
    capHit: sweep.capHit,
  };
}

/** Backwards-compatible entry point: the scheduler and existing tests expect a count. */
export async function expireUnfulfilledOrders(
  now: Date = new Date(),
  max: number = config.expirySweeps.maxPerRun,
  options: LabOrderExpirySweepOptions = {},
): Promise<number> {
  return (await runExpireUnfulfilledOrders(now, max, options)).expired;
}

/**
 * Scheduler for the sweep above (issue #453). Previously an inline hourly
 * setInterval in src/server.ts with no startup run and failures swallowed.
 * Runs once at startup like the other expiry sweeps, then on
 * LAB_ORDER_EXPIRY_SWEEP_INTERVAL_SECONDS (default hourly, as before).
 * Failures are logged by error type only. Started from src/server.ts only.
 */
export function startLabOrderExpiryJob(): () => void {
  let running = false;
  const run = () => {
    if (running) return;
    running = true;
    void expireUnfulfilledOrders()
      .then((expired) => {
        if (expired > 0) {
          logger.info(`[jobs] lab-order expiry: ${expired} expired`);
        }
      })
      .catch((err) => {
        logger.error(
          `[jobs] lab-order expiry failed: ${err instanceof Error ? err.name : typeof err}`,
        );
      })
      .finally(() => {
        running = false;
      });
  };
  run(); // catch up immediately after a restart, then on the interval
  const timer = setInterval(run, config.jobs.labOrderExpirySweepIntervalSeconds * 1000);
  timer.unref();
  return () => clearInterval(timer);
}

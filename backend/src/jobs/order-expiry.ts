// Unconfirmed-order expiry (Phase 4, issue #76; batched in issue #348).
//
// A fulfilled order that is still unconfirmed and undisputed past the
// confirmation window is auto-confirmed. Each row keeps its own transaction:
// the conditional UPDATE re-checks the full eligibility predicate, and the
// audit event is written in that same transaction only when a row was
// actually changed. Two sweepers can therefore run at once — the loser of a
// race sees count 0 and writes no second audit event. No index or schema
// change is needed: the keyset cursor is the id primary key, and the
// eligibility predicate is already indexed by (status, confirmed, disputed).
import { prisma } from '../db/prisma-client';
import { config } from '../config';
import { record, SYSTEM_ACTOR } from '../modules/audit/services';
import { logger } from '../logger';
import { runBatchedSweep, type SweepLogger } from './expiry-sweeps';

export interface OrderExpirySweepOptions {
  /** Defaults to config.expirySweeps.batchSize. */
  batchSize?: number;
  /** Defaults to config.expirySweeps.maxPerRun. */
  maxPerRun?: number;
  logger?: SweepLogger;
}

export async function expireUnconfirmedOrders(
  windowHours: number = config.orders.confirmationWindowHours,
  options: OrderExpirySweepOptions = {},
): Promise<{
  confirmedCount: number;
  selectedCount: number;
  skippedCount: number;
  batches: number;
  capHit: boolean;
}> {
  const threshold = new Date(Date.now() - windowHours * 60 * 60 * 1000);
  const batchSize = options.batchSize ?? config.expirySweeps.batchSize;
  const maxPerRun = options.maxPerRun ?? config.expirySweeps.maxPerRun;
  const loggerOption = options.logger ?? logger;
  const sweep = await runBatchedSweep<{ id: string }, string>({
    job: 'order-expiry',
    batchSize,
    maxPerRun,
    logger: loggerOption,
    selectBatch: (afterId, limit) =>
      prisma.order.findMany({
        where: {
          ...(afterId === null ? {} : { id: { gt: afterId } }),
          status: 'fulfilled',
          confirmed: false,
          disputed: false,
          fulfilledAt: { lt: threshold },
        },
        orderBy: { id: 'asc' },
        take: limit,
        select: { id: true },
      }),
    cursorFrom: (row) => row.id,
    processBatch: async (rows) => {
      let confirmed = 0;
      for (const row of rows) {
        await prisma.$transaction(async (tx) => {
          const updated = await tx.order.updateMany({
            where: {
              id: row.id,
              status: 'fulfilled',
              confirmed: false,
              disputed: false,
              fulfilledAt: { lt: threshold },
            },
            data: {
              confirmed: true,
              confirmedAt: new Date(),
              confirmationSource: 'timeout',
            },
          });

          if (updated.count > 0) {
            confirmed += updated.count;
            await record(tx, SYSTEM_ACTOR, {
              entityType: 'Order',
              entityId: row.id,
              action: 'order.receipt_confirmed',
              fromState: 'fulfilled',
              toState: 'confirmed',
              metadata: { confirmationSource: 'timeout' },
            });
          }
        });
      }
      return { expired: confirmed, skipped: rows.length - confirmed };
    },
  });

  // Issue #515 (ADR 0019 Phase B part 1): FulfillmentRecord receipt
  // confirmation follows the same window and conditional update. The legacy
  // Order sweep above keeps its own cursor and counts; totals are summed so
  // callers and existing tests keep the same result shape.
  const fulfillmentSweep = await runBatchedSweep<{ id: string }, string>({
    job: 'fulfillment-record-expiry',
    batchSize,
    maxPerRun,
    logger: loggerOption,
    selectBatch: (afterId, limit) =>
      prisma.fulfillmentRecord.findMany({
        where: {
          ...(afterId === null ? {} : { id: { gt: afterId } }),
          status: 'fulfilled',
          confirmedAt: null,
          updatedAt: { lt: threshold },
        },
        orderBy: { id: 'asc' },
        take: limit,
        select: { id: true },
      }),
    cursorFrom: (row) => row.id,
    processBatch: async (rows) => {
      let confirmed = 0;
      for (const row of rows) {
        await prisma.$transaction(async (tx) => {
          const updated = await tx.fulfillmentRecord.updateMany({
            where: {
              id: row.id,
              status: 'fulfilled',
              confirmedAt: null,
              updatedAt: { lt: threshold },
            },
            data: { confirmedAt: new Date() },
          });
          if (updated.count > 0) {
            confirmed += updated.count;
            await record(tx, SYSTEM_ACTOR, {
              entityType: 'FulfillmentRecord',
              entityId: row.id,
              action: 'fulfillment.receipt_confirmed',
              fromState: 'fulfilled',
              toState: 'confirmed',
              metadata: { confirmationSource: 'timeout' },
            });
          }
        });
      }
      return { expired: confirmed, skipped: rows.length - confirmed };
    },
  });

  return {
    confirmedCount: sweep.expired + fulfillmentSweep.expired,
    selectedCount: sweep.selected + fulfillmentSweep.selected,
    skippedCount: sweep.skipped + fulfillmentSweep.skipped,
    batches: sweep.batches + fulfillmentSweep.batches,
    capHit: sweep.capHit || fulfillmentSweep.capHit,
  };
}

export function startOrderExpiryJob(): () => void {
  const run = async () => {
    try {
      await expireUnconfirmedOrders();
      // runBatchedSweep already emitted the per-batch and final count logs.
    } catch (err) {
      logger.error({ errType: err instanceof Error ? err.name : typeof err }, 'order expiry job failed');
    }
  };

  const timer = setInterval(run, config.orders.expiryIntervalSeconds * 1000);
  timer.unref();

  // Pick up any pending unconfirmed orders on startup
  void run();

  return () => {
    clearInterval(timer);
  };
}

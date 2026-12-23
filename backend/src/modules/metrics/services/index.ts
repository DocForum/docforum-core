import { prisma } from '../../../db/prisma-client';

const MIN_CELL_COUNT = 5;
const SECONDS_PER_DAY = 86_400;
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

export type BucketUnit = 'week' | 'month';

export type MetricAggregate = {
  eligibleCount: bigint;
  noShowCount: bigint;
  averageLeadSeconds: number | null;
  leadTimeCount: bigint;
};

export type BucketAggregate = MetricAggregate & { bucketStart: Date };

export type BucketWindow = {
  start: Date;
  end: Date;
  partial: boolean;
};

export type MetricsBucket = {
  start: string;
  end: string;
  partial: boolean;
  metrics: ReturnType<typeof formatMetricValues>;
};

const EMPTY_AGGREGATE: MetricAggregate = {
  eligibleCount: 0n,
  noShowCount: 0n,
  averageLeadSeconds: null,
  leadTimeCount: 0n,
};

export async function getSuccessMetrics(from: Date, to: Date, bucket?: BucketUnit) {
  // Run in a transaction so the caller's RLS context is set: outside one, a
  // raw query has no context and the view returns no rows (docs/adr/0014).
  return prisma.$transaction(async (tx) => {
    const [aggregate] = await tx.$queryRaw<MetricAggregate[]>`
      SELECT
        COUNT(*) FILTER (WHERE "status" IN ('completed', 'no_show')) AS "eligibleCount",
        COUNT(*) FILTER (WHERE "status" = 'no_show') AS "noShowCount",
        (AVG(EXTRACT(EPOCH FROM ("appointmentAt" - "bookedAt")))
          FILTER (WHERE "status" IN ('completed', 'no_show')))::double precision AS "averageLeadSeconds",
        COUNT(*) FILTER (WHERE "status" IN ('completed', 'no_show')) AS "leadTimeCount"
      FROM "SuccessMetricAppointment"
      WHERE "appointmentAt" >= ${from} AND "appointmentAt" < ${to}
    `;

    const overall = formatMetrics(aggregate, from, to);
    if (!bucket) return overall;

    // One grouped query for every bucket, not one query per bucket. Weeks are
    // UTC calendar weeks starting Monday (`date_trunc('week', …)` is ISO
    // Monday-based); months are UTC calendar months.
    const rows = await tx.$queryRaw<BucketAggregate[]>`
      SELECT
        date_trunc(${bucket}::text, "appointmentAt", 'UTC') AS "bucketStart",
        COUNT(*) FILTER (WHERE "status" IN ('completed', 'no_show')) AS "eligibleCount",
        COUNT(*) FILTER (WHERE "status" = 'no_show') AS "noShowCount",
        (AVG(EXTRACT(EPOCH FROM ("appointmentAt" - "bookedAt")))
          FILTER (WHERE "status" IN ('completed', 'no_show')))::double precision AS "averageLeadSeconds",
        COUNT(*) FILTER (WHERE "status" IN ('completed', 'no_show')) AS "leadTimeCount"
      FROM "SuccessMetricAppointment"
      WHERE "appointmentAt" >= ${from} AND "appointmentAt" < ${to}
      GROUP BY 1
      ORDER BY 1
    `;

    return {
      ...overall,
      bucketing: {
        unit: bucket,
        timeZone: 'UTC',
        ...(bucket === 'week' ? { weekStartsOn: 'monday' } : {}),
      },
      buckets: formatMetricBuckets(from, to, bucket, rows),
    };
  });
}

/** UTC calendar buckets overlapping [from, to), with partial first/last edges. */
export function buildMetricBuckets(from: Date, to: Date, unit: BucketUnit): BucketWindow[] {
  const buckets: BucketWindow[] = [];
  let start = truncateUtc(from, unit);
  while (start.getTime() < to.getTime()) {
    const end = nextBucketStart(start, unit);
    buckets.push({
      start,
      end,
      partial: start.getTime() < from.getTime() || end.getTime() > to.getTime(),
    });
    start = end;
  }
  return buckets;
}

function truncateUtc(date: Date, unit: BucketUnit): Date {
  if (unit === 'month') {
    return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1));
  }
  // Postgres `date_trunc('week', …)` starts weeks on Monday; `getUTCDay()`
  // returns 0 for Sunday, so shift it to a Monday-based offset.
  const daysSinceMonday = (date.getUTCDay() + 6) % 7;
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() - daysSinceMonday));
}

function nextBucketStart(start: Date, unit: BucketUnit): Date {
  if (unit === 'month') {
    return new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 1));
  }
  return new Date(start.getTime() + WEEK_MS);
}

/** Formats every bucket in the range, including empty buckets (suppressed). */
export function formatMetricBuckets(
  from: Date,
  to: Date,
  unit: BucketUnit,
  aggregates: readonly BucketAggregate[],
): MetricsBucket[] {
  const byStart = new Map(aggregates.map((aggregate) => [aggregate.bucketStart.getTime(), aggregate]));
  return buildMetricBuckets(from, to, unit).map((bucket) => ({
    start: bucket.start.toISOString(),
    end: bucket.end.toISOString(),
    partial: bucket.partial,
    metrics: formatMetricValues(byStart.get(bucket.start.getTime()) ?? EMPTY_AGGREGATE),
  }));
}

export function formatMetricValues(aggregate: MetricAggregate) {
  const n = Number(aggregate.eligibleCount);
  const suppressed = n < MIN_CELL_COUNT;
  return {
    noShowRate: {
      status: suppressed ? 'suppressed' : 'available',
      value: suppressed ? null : Number(aggregate.noShowCount) / n,
      numerator: suppressed ? null : Number(aggregate.noShowCount),
      denominator: suppressed ? null : n,
    },
    bookingLeadTimeDays: {
      status: Number(aggregate.leadTimeCount) < MIN_CELL_COUNT ? 'suppressed' : 'available',
      value: Number(aggregate.leadTimeCount) < MIN_CELL_COUNT || aggregate.averageLeadSeconds === null
        ? null
        : aggregate.averageLeadSeconds / SECONDS_PER_DAY,
      unit: 'days',
      denominator: Number(aggregate.leadTimeCount) < MIN_CELL_COUNT ? null : Number(aggregate.leadTimeCount),
    },
    timeFromSymptomToOrder: { status: 'not_yet_available', value: null },
    referralCompletionRate: { status: 'not_yet_available', value: null },
    ordersFulfilledWithinNDays: { status: 'not_yet_available', value: null },
  };
}

export function formatMetrics(aggregate: MetricAggregate, from: Date, to: Date) {
  return {
    window: { from: from.toISOString(), to: to.toISOString(), timeZone: 'UTC' },
    minimumCellCount: MIN_CELL_COUNT,
    metrics: formatMetricValues(aggregate),
  };
}

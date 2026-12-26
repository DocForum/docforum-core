import { describe, expect, it } from 'vitest';
import { buildMetricBuckets, formatMetricBuckets, formatMetrics } from '../../src/modules/metrics/services';
import { metricsQuerySchema } from '../../src/modules/metrics/validation';

const from = new Date('2026-01-01T00:00:00.000Z');
const to = new Date('2026-02-01T00:00:00.000Z');

describe('success metrics formatting', () => {
  it('requires offset-aware dates and a bounded, increasing UTC interval', () => {
    expect(metricsQuerySchema.safeParse({ from: '2026-01-01', to: '2026-01-02' }).success).toBe(false);
    expect(metricsQuerySchema.safeParse({ from: '2026-01-02T00:00:00Z', to: '2026-01-01T00:00:00Z' }).success).toBe(false);
    expect(metricsQuerySchema.safeParse({ from: '2025-01-01T00:00:00Z', to: '2026-02-02T00:00:00Z' }).success).toBe(false);
  });

  it('computes no-show rate and average booking lead time for eligible appointments', () => {
    const result = formatMetrics({
      eligibleCount: 10n,
      noShowCount: 2n,
      averageLeadSeconds: 172_800,
      leadTimeCount: 10n,
    }, from, to);

    expect(result.window.timeZone).toBe('UTC');
    expect(result.metrics.noShowRate).toMatchObject({ status: 'available', value: 0.2, numerator: 2, denominator: 10 });
    expect(result.metrics.bookingLeadTimeDays).toMatchObject({ status: 'available', value: 2, denominator: 10 });
    expect(result.metrics.referralCompletionRate.status).toBe('not_yet_available');
    expect(result.metrics.timeFromSymptomToOrder.status).toBe('not_yet_available');
    expect(result.metrics.ordersFulfilledWithinNDays.status).toBe('not_yet_available');
  });

  it('suppresses aggregate values when fewer than five records qualify', () => {
    const result = formatMetrics({
      eligibleCount: 4n,
      noShowCount: 1n,
      averageLeadSeconds: 86_400,
      leadTimeCount: 4n,
    }, from, to);

    expect(result.metrics.noShowRate).toMatchObject({ status: 'suppressed', value: null, numerator: null, denominator: null });
    expect(result.metrics.bookingLeadTimeDays).toMatchObject({ status: 'suppressed', value: null, denominator: null });
  });
});

describe('success metrics buckets', () => {
  it('accepts week|month buckets and rejects other values', () => {
    expect(metricsQuerySchema.safeParse({ from: '2026-01-01T00:00:00Z', to: '2026-01-10T00:00:00Z', bucket: 'week' }).success).toBe(true);
    expect(metricsQuerySchema.safeParse({ from: '2026-01-01T00:00:00Z', to: '2026-02-10T00:00:00Z', bucket: 'month' }).success).toBe(true);
    expect(metricsQuerySchema.safeParse({ from: '2026-01-01T00:00:00Z', to: '2026-01-10T00:00:00Z', bucket: 'day' }).success).toBe(false);
  });

  it('marks partial first and last UTC weeks, starting on Monday', () => {
    // 2026-01-01 is a Thursday, so its week starts on Monday 2025-12-29.
    const buckets = buildMetricBuckets(
      new Date('2026-01-01T00:00:00.000Z'),
      new Date('2026-01-20T10:00:00.000Z'),
      'week',
    );
    expect(buckets.map(({ start, end, partial }) => ({
      start: start.toISOString(),
      end: end.toISOString(),
      partial,
    }))).toEqual([
      { start: '2025-12-29T00:00:00.000Z', end: '2026-01-05T00:00:00.000Z', partial: true },
      { start: '2026-01-05T00:00:00.000Z', end: '2026-01-12T00:00:00.000Z', partial: false },
      { start: '2026-01-12T00:00:00.000Z', end: '2026-01-19T00:00:00.000Z', partial: false },
      { start: '2026-01-19T00:00:00.000Z', end: '2026-01-26T00:00:00.000Z', partial: true },
    ]);
  });

  it('starts UTC month buckets on the first and crosses a year boundary', () => {
    const buckets = buildMetricBuckets(
      new Date('2025-12-15T12:00:00.000Z'),
      new Date('2026-02-02T00:00:00.000Z'),
      'month',
    );
    expect(buckets.map(({ start, end, partial }) => ({
      start: start.toISOString(),
      end: end.toISOString(),
      partial,
    }))).toEqual([
      { start: '2025-12-01T00:00:00.000Z', end: '2026-01-01T00:00:00.000Z', partial: true },
      { start: '2026-01-01T00:00:00.000Z', end: '2026-02-01T00:00:00.000Z', partial: false },
      { start: '2026-02-01T00:00:00.000Z', end: '2026-03-01T00:00:00.000Z', partial: true },
    ]);
  });

  it('suppresses each bucket independently and keeps empty buckets suppressed', () => {
    const from = new Date('2026-06-01T00:00:00.000Z');
    const to = new Date('2026-06-29T00:00:00.000Z');
    const buckets = formatMetricBuckets(from, to, 'week', [
      {
        bucketStart: new Date('2026-06-01T00:00:00.000Z'),
        eligibleCount: 5n,
        noShowCount: 1n,
        averageLeadSeconds: 172_800,
        leadTimeCount: 5n,
      },
      {
        bucketStart: new Date('2026-06-08T00:00:00.000Z'),
        eligibleCount: 4n,
        noShowCount: 2n,
        averageLeadSeconds: 86_400,
        leadTimeCount: 4n,
      },
    ]);

    expect(buckets).toHaveLength(4);
    expect(buckets[0].partial).toBe(false);
    expect(buckets[0].metrics.noShowRate).toEqual({ status: 'available', value: 0.2, numerator: 1, denominator: 5 });
    expect(buckets[0].metrics.bookingLeadTimeDays).toMatchObject({ status: 'available', value: 2, denominator: 5 });
    expect(buckets[1].metrics.noShowRate).toEqual({ status: 'suppressed', value: null, numerator: null, denominator: null });
    expect(buckets[1].metrics.bookingLeadTimeDays).toMatchObject({ status: 'suppressed', value: null, denominator: null });
    expect(buckets[2].metrics.noShowRate).toEqual({ status: 'suppressed', value: null, numerator: null, denominator: null });
    expect(buckets[3].metrics.bookingLeadTimeDays).toMatchObject({ status: 'suppressed', value: null, denominator: null });
  });
});

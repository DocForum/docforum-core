// Audit CSV export query validation (issue #512): required bounded date
// range, same optional filters as the JSON list, no cursor/limit, unknown
// parameters rejected.
import { describe, expect, it } from 'vitest';
import { AUDIT_CSV_MAX_RANGE_DAYS, auditEventsCsvQuerySchema } from '../../src/modules/audit/validation';

describe('auditEventsCsvQuerySchema', () => {
  it('requires from/to and parses ISO dates', () => {
    expect(auditEventsCsvQuerySchema.safeParse({}).success).toBe(false);
    expect(auditEventsCsvQuerySchema.safeParse({ from: '2026-12-01' }).success).toBe(false);
    expect(auditEventsCsvQuerySchema.safeParse({ to: '2026-12-02' }).success).toBe(false);
    const parsed = auditEventsCsvQuerySchema.parse({
      from: '2026-12-01T00:00:00Z',
      to: '2026-12-02T00:00:00Z',
      entityType: 'FacilityProfile',
      entityId: 'f1',
      actorUserId: 'u1',
    });
    expect(parsed.from).toEqual(new Date('2026-12-01T00:00:00Z'));
    expect(parsed.to).toEqual(new Date('2026-12-02T00:00:00Z'));
  });

  it('rejects inverted ranges and ranges longer than the cap', () => {
    expect(auditEventsCsvQuerySchema.safeParse({ from: '2026-12-02', to: '2026-12-01' }).success).toBe(false);
    expect(
      auditEventsCsvQuerySchema.safeParse({ from: '2026-01-01', to: `2026-04-03` }).success,
    ).toBe(AUDIT_CSV_MAX_RANGE_DAYS >= 92);
    // 93 days: just over the 92-day cap.
    expect(auditEventsCsvQuerySchema.safeParse({ from: '2026-01-01', to: '2026-04-04' }).success).toBe(false);
    expect(auditEventsCsvQuerySchema.safeParse({ from: '2026-01-01', to: '2026-04-03' }).success).toBe(true);
  });

  it('rejects entityId without entityType, cursor/limit and unknown params', () => {
    expect(auditEventsCsvQuerySchema.safeParse({ from: '2026-12-01', to: '2026-12-02', entityId: 'x' }).success).toBe(false);
    expect(auditEventsCsvQuerySchema.safeParse({ from: '2026-12-01', to: '2026-12-02', limit: '10' }).success).toBe(false);
    expect(auditEventsCsvQuerySchema.safeParse({ from: '2026-12-01', to: '2026-12-02', cursor: 'abc' }).success).toBe(false);
    expect(auditEventsCsvQuerySchema.safeParse({ from: '2026-12-01', to: '2026-12-02', unknown: 'x' }).success).toBe(false);
  });
});

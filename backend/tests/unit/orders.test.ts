import { describe, expect, it } from 'vitest';
import { computeConfirmedSignal, formatOrderResponse } from '../../src/utils/order-utils';
import { prescriptionSchema } from '../../src/modules/orders/validation';

describe('orders unit tests', () => {
  describe('computeConfirmedSignal', () => {
    it('returns true if order is explicitly confirmed', () => {
      const signal = computeConfirmedSignal({
        confirmed: true,
        status: 'fulfilled',
        disputed: false,
        fulfilledAt: new Date(),
      }, 72);
      expect(signal).toBe(true);
    });

    it('returns false if order is issued and not confirmed', () => {
      const signal = computeConfirmedSignal({
        confirmed: false,
        status: 'issued',
        disputed: false,
        fulfilledAt: null,
      }, 72);
      expect(signal).toBe(false);
    });

    it('returns false if order is fulfilled, not confirmed, and window has NOT elapsed', () => {
      const signal = computeConfirmedSignal({
        confirmed: false,
        status: 'fulfilled',
        disputed: false,
        fulfilledAt: new Date(Date.now() - 10 * 60 * 60 * 1000), // 10 hrs ago
      }, 72);
      expect(signal).toBe(false);
    });

    it('returns true if order is fulfilled, not disputed, and window HAS elapsed', () => {
      const signal = computeConfirmedSignal({
        confirmed: false,
        status: 'fulfilled',
        disputed: false,
        fulfilledAt: new Date(Date.now() - 73 * 60 * 60 * 1000), // 73 hrs ago
      }, 72);
      expect(signal).toBe(true);
    });

    it('returns false if window elapsed BUT order is disputed', () => {
      const signal = computeConfirmedSignal({
        confirmed: false,
        status: 'fulfilled',
        disputed: true,
        fulfilledAt: new Date(Date.now() - 100 * 60 * 60 * 1000), // 100 hrs ago
      }, 72);
      expect(signal).toBe(false);
    });

    it('formats order response with confirmedSignal property', () => {
      const order = {
        id: 'ord-1',
        confirmed: true,
        status: 'fulfilled',
        disputed: false,
        fulfilledAt: new Date(),
      };
      const formatted = formatOrderResponse(order, 72);
      expect(formatted.confirmedSignal).toBe(true);
    });
  });
});

// Issue #371: duplicate drugs within one prescription are refused. The rule
// is one line per drug whatever the dosage — a different dosage is not a
// different drug, and prescriptions are append-only so a duplicate can only
// be fixed with a correction.
describe('prescriptionSchema duplicate drugs (issue #371)', () => {
  const FACILITY_ID = '00000000-0000-4000-8000-000000000001';
  const item = {
    drugName: 'Amoxicillin',
    dosage: '500 mg',
    frequency: 'three times daily',
    duration: '7 days',
    quantity: 21,
    unit: 'tablets',
  };
  const body = (items: unknown[]) => ({ facilityProfileId: FACILITY_ID, amountStroops: '1500000', items });

  it('accepts distinct drugs', () => {
    const result = prescriptionSchema.safeParse(body([item, { ...item, drugName: 'Ibuprofen' }]));
    expect(result.success).toBe(true);
  });

  it('rejects a trimmed, case-insensitive duplicate drugName and names the duplicate', () => {
    const result = prescriptionSchema.safeParse(body([item, { ...item, drugName: '  amoxicillin  ' }]));
    expect(result.success).toBe(false);
    if (result.success) return;
    const issue = result.error.issues[0]!;
    expect(issue.message).toContain('amoxicillin');
    expect(issue.message.toLowerCase()).toContain('duplicate drug');
    expect((issue as { params?: { code?: string } }).params?.code).toBe('PRESCRIPTION_DUPLICATE_DRUG');
    expect(issue.path).toEqual(['items', 1]);
  });

  it('rejects the same drug at a different dosage (documented rule: dosage does not make it a new drug)', () => {
    const result = prescriptionSchema.safeParse(body([item, { ...item, dosage: '250 mg', frequency: 'twice daily' }]));
    expect(result.success).toBe(false);
  });

  it('rejects the same catalog medicationId twice, even without drugName', () => {
    const medicationId = '00000000-0000-4000-8000-000000000002';
    const { drugName: _drugName, ...catalogItem } = item;
    const result = prescriptionSchema.safeParse(body([
      { ...catalogItem, medicationId },
      { ...catalogItem, medicationId, dosage: '250 mg' },
    ]));
    expect(result.success).toBe(false);
    if (result.success) return;
    expect((result.error.issues[0] as { params?: { code?: string } }).params?.code).toBe('PRESCRIPTION_DUPLICATE_DRUG');
  });
});

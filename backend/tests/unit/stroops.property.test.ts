// Property tests for the smallest-unit amount gate (issue #533).
//
// parseStroopsAmount is the single validator every price and payment amount
// passes through; formatSmallestUnit turns a stored amount back into the
// decimal string a ledger CSV shows. Both are exercised here against random
// inputs, with the oracle built from BigInt arithmetic only — never a
// float — so a rounding slip in the test itself can't mask a real one.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { HttpError } from '../../src/http-error';
import { MAX_STROOPS, parseStroopsAmount } from '../../src/utils/stroops';
import { formatSmallestUnit } from '../../src/utils/csv';

const seed = Number(process.env.PROPERTY_TEST_SEED ?? 424242);
const numRuns = Number(process.env.PROPERTY_TEST_RUNS ?? 300);

/** A BigInt uniformly distributed across [min, max], inclusive. */
const bigIntInRange = (min: bigint, max: bigint) => fc.bigInt({ min, max });

describe('parseStroopsAmount properties', () => {
  it('parses any digit string in [1, MAX_STROOPS] to the same BigInt', () => {
    fc.assert(fc.property(
      bigIntInRange(1n, MAX_STROOPS),
      (value) => {
        expect(parseStroopsAmount(value.toString())).toBe(value);
      },
    ), { seed, numRuns });
  });

  it('rejects a digit string above MAX_STROOPS', () => {
    fc.assert(fc.property(
      bigIntInRange(MAX_STROOPS + 1n, MAX_STROOPS * 4n + 7n),
      (value) => {
        expect(() => parseStroopsAmount(value.toString())).toThrow(HttpError);
        try {
          parseStroopsAmount(value.toString());
        } catch (err) {
          expect((err as HttpError).code).toBe('INVALID_AMOUNT');
        }
      },
    ), { seed: seed + 1, numRuns });
  });

  it('rejects zero and negative digit strings, a sign included', () => {
    fc.assert(fc.property(
      bigIntInRange(0n, MAX_STROOPS),
      fc.boolean(),
      (magnitude, negative) => {
        const text = negative ? `-${magnitude.toString()}` : magnitude.toString();
        if (!negative && magnitude > 0n) return; // only the rejected shapes
        expect(() => parseStroopsAmount(text)).toThrow(HttpError);
      },
    ), { seed: seed + 2, numRuns });
  });

  it('rejects a string with a decimal point, exponent or whitespace', () => {
    const malformed = fc.oneof(
      fc.tuple(bigIntInRange(1n, MAX_STROOPS), fc.integer({ min: 1, max: 9 }))
        .map(([whole, frac]) => `${whole}.${frac}`),
      bigIntInRange(1n, 1000n).map((n) => `${n}e7`),
      bigIntInRange(1n, MAX_STROOPS).map((n) => ` ${n}`),
      bigIntInRange(1n, MAX_STROOPS).map((n) => `${n} `),
      bigIntInRange(1n, MAX_STROOPS).map((n) => `${n}\n`),
    );
    fc.assert(fc.property(
      malformed,
      (text) => {
        expect(() => parseStroopsAmount(text)).toThrow(HttpError);
      },
    ), { seed: seed + 3, numRuns });
  });

  it('accepts any safe-integer number in range and rejects unsafe ones', () => {
    fc.assert(fc.property(
      fc.integer({ min: 1, max: Number.MAX_SAFE_INTEGER }),
      (value) => {
        expect(parseStroopsAmount(value)).toBe(BigInt(value));
      },
    ), { seed: seed + 4, numRuns });

    fc.assert(fc.property(
      fc.double({ min: Number.MAX_SAFE_INTEGER + 1, max: Number.MAX_SAFE_INTEGER * 4, noNaN: true }),
      (value) => {
        expect(() => parseStroopsAmount(value)).toThrow(HttpError);
      },
    ), { seed: seed + 5, numRuns });
  });

  it('accepts a bigint in range directly and rejects one above MAX_STROOPS', () => {
    fc.assert(fc.property(
      bigIntInRange(1n, MAX_STROOPS),
      (value) => {
        expect(parseStroopsAmount(value)).toBe(value);
      },
    ), { seed: seed + 6, numRuns });

    fc.assert(fc.property(
      bigIntInRange(MAX_STROOPS + 1n, MAX_STROOPS * 2n),
      (value) => {
        expect(() => parseStroopsAmount(value)).toThrow(HttpError);
      },
    ), { seed: seed + 7, numRuns });
  });
});

describe('formatSmallestUnit round trip', () => {
  /** Parses a formatSmallestUnit(x, decimals) output back to a BigInt of
   * smallest units, using only BigInt arithmetic (no floats). */
  function parseBackToSmallestUnits(formatted: string, decimals: number): bigint {
    const negative = formatted.startsWith('-');
    const unsigned = negative ? formatted.slice(1) : formatted;
    const [whole, fraction = ''] = unsigned.split('.');
    const paddedFraction = fraction.padEnd(decimals, '0');
    const magnitude = BigInt(whole + paddedFraction || '0');
    return negative ? -magnitude : magnitude;
  }

  it('round-trips any amount at 7 decimals, including amounts below 10^7', () => {
    fc.assert(fc.property(
      bigIntInRange(0n, MAX_STROOPS),
      (amount) => {
        const formatted = formatSmallestUnit(amount, 7);
        expect(parseBackToSmallestUnits(formatted, 7)).toBe(amount);
      },
    ), { seed: seed + 8, numRuns });
  });

  it('round-trips negative amounts at 7 decimals', () => {
    fc.assert(fc.property(
      bigIntInRange(1n, MAX_STROOPS),
      (magnitude) => {
        const amount = -magnitude;
        const formatted = formatSmallestUnit(amount, 7);
        expect(formatted.startsWith('-')).toBe(true);
        expect(parseBackToSmallestUnits(formatted, 7)).toBe(amount);
      },
    ), { seed: seed + 9, numRuns });
  });

  it('round-trips at other decimal counts, including zero', () => {
    fc.assert(fc.property(
      bigIntInRange(0n, MAX_STROOPS),
      fc.integer({ min: 0, max: 12 }),
      (amount, decimals) => {
        const formatted = formatSmallestUnit(amount, decimals);
        expect(parseBackToSmallestUnits(formatted, decimals)).toBe(amount);
      },
    ), { seed: seed + 10, numRuns });
  });
});

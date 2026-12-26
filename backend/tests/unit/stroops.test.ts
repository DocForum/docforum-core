// Issue #368: the single exact smallest-unit → decimal conversion (utils/stroops).
// Covers trailing zeros, very large values and zero — all via BigInt/string,
// never Number.
import { describe, expect, it } from 'vitest';
import { formatSmallestUnit } from '../../src/utils/stroops';

describe('formatSmallestUnit', () => {
  it('keeps trailing zeros at the asset scale', () => {
    expect(formatSmallestUnit(50_000_000n, 7)).toBe('5.0000000');
    expect(formatSmallestUnit(10_000_000n, 7)).toBe('1.0000000');
    expect(formatSmallestUnit(1_000_000_000n, 7)).toBe('100.0000000');
    expect(formatSmallestUnit(20n, 7)).toBe('0.0000020');
  });

  it('formats a whole number when the asset has zero decimals', () => {
    expect(formatSmallestUnit(1_000_000n, 0)).toBe('1000000');
    expect(formatSmallestUnit(0n, 0)).toBe('0');
  });

  it('formats zero with the full decimal scale', () => {
    expect(formatSmallestUnit(0n, 7)).toBe('0.0000000');
    expect(formatSmallestUnit(0n, 2)).toBe('0.00');
  });

  it('keeps every digit of very large values beyond Number.MAX_SAFE_INTEGER', () => {
    // 2^53 + 1 in 7-decimal units — a Number would round it.
    expect(formatSmallestUnit(9_007_199_254_740_993n, 7)).toBe('900719925.4740993');
    // Contract upper bound (i128::MAX) still formats exactly.
    const max = (1n << 127n) - 1n;
    expect(formatSmallestUnit(max, 7)).toBe(
      '17014118346046923173168730371588.4105727',
    );
  });

  it('rejects a negative or fractional decimals value', () => {
    expect(() => formatSmallestUnit(1n, -1)).toThrow();
    expect(() => formatSmallestUnit(1n, 1.5)).toThrow();
  });
});

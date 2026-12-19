import { describe, expect, it } from 'vitest';
import { calculateCheckoutFee } from '../../lib/billing/checkout-fee';

describe('HostSuite checkout fee', () => {
  const rule = { percentageFee: 7.5, fixedFee: 0, feeCap: null };

  it('calculates the approved 7.5% fee on the service subtotal', () => {
    expect(calculateCheckoutFee(10_000, rule)).toBe(750);
    expect(calculateCheckoutFee(30_000, rule)).toBe(2_250);
  });

  it('includes a configured fixed fee and rounds to two decimals', () => {
    expect(calculateCheckoutFee(1_234.56, { percentageFee: 7.5, fixedFee: 25, feeCap: null })).toBe(117.59);
  });

  it('respects a configured fee cap', () => {
    expect(calculateCheckoutFee(100_000, { percentageFee: 7.5, fixedFee: 0, feeCap: 5_000 })).toBe(5_000);
  });

  it('returns zero for missing rules or invalid subtotals', () => {
    expect(calculateCheckoutFee(10_000, null)).toBe(0);
    expect(calculateCheckoutFee(Number.NaN, rule)).toBe(0);
    expect(calculateCheckoutFee(-10, rule)).toBe(0);
  });
});

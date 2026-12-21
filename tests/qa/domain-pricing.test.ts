import { describe, expect, it } from 'vitest';
import { calculateDomainRetailPrice, defaultDomainMarkup } from '../../lib/domains/pricing';

describe('domain markup policy', () => {
  it('uses the agreed TLD-specific defaults', () => {
    expect(defaultDomainMarkup('.com.ng')).toBe(80);
    expect(defaultDomainMarkup('.ng')).toBe(30.5);
    expect(defaultDomainMarkup('.com')).toBe(20);
    expect(defaultDomainMarkup('.net')).toBe(22.5);
    expect(defaultDomainMarkup('.co.uk')).toBe(22.5);
  });

  it('calculates the agreed retail prices with nearest-₦100 rounding', () => {
    expect(calculateDomainRetailPrice(3000, 80)).toBe(5400);
    expect(calculateDomainRetailPrice(9200, 30.5)).toBe(12000);
    expect(calculateDomainRetailPrice(14999, 20)).toBe(18000);
  });

  it('applies the 22.5% default to other supported extensions', () => {
    expect(calculateDomainRetailPrice(10000, defaultDomainMarkup('.net'))).toBe(12300);
  });

  it('rejects invalid supplier costs and markup values', () => {
    expect(() => calculateDomainRetailPrice(0, 22.5)).toThrow('INVALID_DOMAIN_PRICING_INPUT');
    expect(() => calculateDomainRetailPrice(1000, 501)).toThrow('INVALID_DOMAIN_PRICING_INPUT');
  });
});

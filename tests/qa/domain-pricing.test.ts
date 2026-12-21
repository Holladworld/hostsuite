import { describe, expect, it } from 'vitest';
import { calculateDomainRetailPrice, defaultDomainMarkup, isLiveVerifiedDomainRegistrationPrice } from '../../lib/domains/pricing';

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

describe('verified domain registration eligibility', () => {
  it('accepts only positive live-verified one-year price snapshots with a valid timestamp', () => {
    const verified = {
      quote_status: 'live_verified',
      supplier_cost: 9200,
      retail_price: 12000,
      verified_at: '2026-12-20T10:00:00.000Z',
    };
    expect(isLiveVerifiedDomainRegistrationPrice(verified)).toBe(true);
    expect(isLiveVerifiedDomainRegistrationPrice({ ...verified, quote_status: 'admin_entered' })).toBe(false);
    expect(isLiveVerifiedDomainRegistrationPrice({ ...verified, supplier_cost: 0 })).toBe(false);
    expect(isLiveVerifiedDomainRegistrationPrice({ ...verified, retail_price: 0 })).toBe(false);
    expect(isLiveVerifiedDomainRegistrationPrice({ ...verified, verified_at: null })).toBe(false);
    expect(isLiveVerifiedDomainRegistrationPrice({ ...verified, verified_at: 'not-a-date' })).toBe(false);
    expect(isLiveVerifiedDomainRegistrationPrice(null)).toBe(false);
  });
});

import { describe, expect, it } from 'vitest';
import { getCheckoutProviderBlock } from '../../lib/billing/checkout-validation';

describe('domain supplier checkout readiness', () => {
  it('keeps GO54 unavailable until its own supplier pricing integration is verified', () => {
    expect(getCheckoutProviderBlock('domain', 'go54')).toContain('temporarily unavailable');
  });
});

import { describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ lookupDomainAvailability: vi.fn() }));
vi.mock('../../lib/domains/rdap', () => ({ lookupDomainAvailability: mocks.lookupDomainAvailability }));

import { getCheckoutProviderBlock, verifyDomainAvailability } from '../../lib/billing/checkout-validation';

describe('domain supplier checkout readiness', () => {
  it('bypasses cached RDAP results during the final checkout availability recheck', async () => {
    mocks.lookupDomainAvailability.mockResolvedValue({ status: 'available', source: 'rdap' });
    await expect(verifyDomainAvailability('example.com')).resolves.toEqual({ ok: true });
    expect(mocks.lookupDomainAvailability).toHaveBeenCalledWith('example.com', expect.any(Function), { cache: false });
  });

  it('keeps GO54 unavailable until its own supplier pricing integration is verified', () => {
    expect(getCheckoutProviderBlock('domain', 'go54')).toContain('temporarily unavailable');
  });
});

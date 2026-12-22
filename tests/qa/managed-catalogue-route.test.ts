import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  verifyAdmin: vi.fn(),
  createAdminSupabaseClient: vi.fn(),
}));

vi.mock('@/lib/supabase-server', () => ({ verifyAdmin: mocks.verifyAdmin }));
vi.mock('@/lib/supabase-admin', () => ({ createAdminSupabaseClient: mocks.createAdminSupabaseClient }));

import { PATCH } from '@/app/api/admin/billing/managed-catalogue/route';

function request(body: Record<string, unknown>) {
  return new Request('https://hostsuite.test/api/admin/billing/managed-catalogue', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

function planPayload(planKey: 'starter_ops' | 'managed_growth', includedServiceKinds: string[]) {
  return {
    planKey,
    name: planKey === 'starter_ops' ? 'Starter Ops' : 'Managed Growth',
    tagline: 'Managed website care',
    features: ['One managed website'],
    includedServiceKinds,
    launchAnnual: planKey === 'starter_ops' ? 120000 : 216000,
    standard: { monthly: 30000, quarterly: 90000, yearly: 360000 },
  };
}

describe('managed plan catalogue admin validation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.verifyAdmin.mockResolvedValue(true);
    mocks.createAdminSupabaseClient.mockReturnValue({
      rpc: vi.fn(async () => ({ error: null })),
    });
  });

  it('accepts Starter Ops backup_weekly entitlement when saving the catalogue', async () => {
    const response = await PATCH(request(planPayload('starter_ops', ['email_setup', 'backup_weekly'])));
    expect(response.status).toBe(200);
    expect(mocks.createAdminSupabaseClient).toHaveBeenCalledOnce();
  });

  it('accepts Managed Growth backup_daily and all seeded entitlements when saving the catalogue', async () => {
    const response = await PATCH(request(planPayload('managed_growth', [
      'email_setup',
      'backup_daily',
      'website_business_audit',
      'ga4_setup',
      'search_console_setup',
    ])));
    expect(response.status).toBe(200);
    expect(mocks.createAdminSupabaseClient).toHaveBeenCalledOnce();
  });

  it('accepts the full set of seven supported entitlement kinds', async () => {
    const response = await PATCH(request(planPayload('managed_growth', [
      'email_setup',
      'backup_weekly',
      'backup_daily',
      'website_business_audit',
      'ga4_setup',
      'search_console_setup',
      'availability_monitoring',
    ])));
    expect(response.status).toBe(200);
  });
});

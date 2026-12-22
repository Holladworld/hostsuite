import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ createAdminSupabaseClient: vi.fn() }));
vi.mock('@/lib/supabase-admin', () => ({ createAdminSupabaseClient: mocks.createAdminSupabaseClient }));

import { activateManagedPlanSubscription } from '@/lib/billing/managed-plan-settlement';

function makeAdmin() {
  const state = {
    subscription: null as Record<string, unknown> | null,
    credentials: null as Record<string, unknown> | null,
  };
  const client = {
    from: vi.fn((table: string) => {
      if (table === 'billing_subscriptions') {
        return {
          upsert: vi.fn((values: Record<string, unknown>) => {
            state.subscription = values;
            return {
              select: vi.fn(() => ({
                single: vi.fn(async () => ({ data: { id: 'subscription-123' }, error: null })),
              })),
            };
          }),
        };
      }
      if (table === 'billing_subscription_provider_credentials') {
        return {
          select: vi.fn(() => ({
            eq: vi.fn(() => ({
              maybeSingle: vi.fn(async () => ({ data: null, error: null })),
            })),
          })),
          upsert: vi.fn(async (values: Record<string, unknown>) => {
            state.credentials = values;
            return { error: null };
          }),
        };
      }
      throw new Error(`Unexpected table: ${table}`);
    }),
  };
  return { client, state };
}

describe('managed-plan subscription activation after verified payment', () => {
  beforeEach(() => vi.clearAllMocks());

  it('records a launch annual subscription as paid-through with no automatic renewal', async () => {
    const admin = makeAdmin();
    mocks.createAdminSupabaseClient.mockReturnValue(admin.client);

    const activated = await activateManagedPlanSubscription({
      id: 'order-launch',
      user_id: 'user-123',
      paid_at: '2026-12-01T00:00:00.000Z',
      provider: 'paystack',
      metadata: {
        source: 'managed_plan',
        product_id: 'product-starter-launch',
        plan_name: 'Starter Ops',
        plan_key: 'starter_ops',
        interval: 'yearly',
        term_amount: 120_000,
        checkout_fee_amount: 9_000,
        checkout_fee_pct: 7.5,
        total_amount: 129_000,
        currency: 'NGN',
        auto_renew: false,
        service_terms_accepted_at: '2026-12-01T00:00:00.000Z',
        service_terms_version: 'hostsuite-managed-care-terms-2026-12',
      },
    });

    expect(activated).toBe(true);
    expect(admin.state.subscription).toMatchObject({
      user_id: 'user-123',
      product_id: 'product-starter-launch',
      source_order_id: 'order-launch',
      service_name: 'Starter Ops',
      amount: 129_000,
      currency: 'NGN',
      interval: 'yearly',
      status: 'active',
      auto_renew: false,
      provider: null,
      cancel_at_period_end: true,
      metadata: {
        source_order_id: 'order-launch',
        plan_key: 'starter_ops',
        base_amount: 120_000,
        checkout_fee_amount: 9_000,
        checkout_fee_pct: 7.5,
        total_amount: 129_000,
        currency: 'NGN',
      },
    });
    expect(admin.state.subscription?.current_period_start).toBe('2026-12-01T00:00:00.000Z');
    expect(admin.state.subscription?.current_period_end).toBe('2027-12-01T00:00:00.000Z');
    expect(admin.state.credentials).toBeNull();
  });

  it('records standard recurring consent and links provider credentials', async () => {
    const admin = makeAdmin();
    mocks.createAdminSupabaseClient.mockReturnValue(admin.client);

    const activated = await activateManagedPlanSubscription({
      id: 'order-recurring',
      user_id: 'user-456',
      paid_at: '2026-12-10T00:00:00.000Z',
      provider: 'paystack',
      metadata: {
        source: 'managed_plan',
        product_id: 'product-growth-monthly',
        plan_name: 'Managed Growth',
        plan_key: 'managed_growth',
        interval: 'monthly',
        term_amount: 70_000,
        checkout_fee_amount: 5_250,
        checkout_fee_pct: 7.5,
        total_amount: 75_250,
        currency: 'NGN',
        auto_renew: true,
        renewal_consent_at: '2026-12-10T00:00:00.000Z',
        renewal_terms_version: 'managed-care-recurring-v1',
        provider_plan_id: 'PLN_test',
        customer_email: 'buyer@example.test',
        service_terms_accepted_at: '2026-12-10T00:00:00.000Z',
        service_terms_version: 'hostsuite-managed-care-terms-2026-12',
      },
    }, {
      id: 'SUB_test',
      token: 'TOKEN_test',
      customerEmail: 'BUYER@example.test',
      planId: 'PLN_test',
      nextBillingAt: '2027-01-10T00:00:00.000Z',
    });

    expect(activated).toBe(true);
    expect(admin.state.subscription).toMatchObject({
      user_id: 'user-456',
      product_id: 'product-growth-monthly',
      source_order_id: 'order-recurring',
      service_name: 'Managed Growth',
      amount: 75_250,
      interval: 'monthly',
      status: 'active',
      auto_renew: true,
      provider: 'paystack',
      renewal_consent_at: '2026-12-10T00:00:00.000Z',
      renewal_terms_version: 'managed-care-recurring-v1',
      cancel_at_period_end: false,
      metadata: {
        source_order_id: 'order-recurring',
        plan_key: 'managed_growth',
        base_amount: 70_000,
        checkout_fee_amount: 5_250,
        checkout_fee_pct: 7.5,
        total_amount: 75_250,
        currency: 'NGN',
      },
    });
    expect(admin.state.subscription?.current_period_end).toBe('2027-01-10T00:00:00.000Z');
    expect(admin.state.credentials).toMatchObject({
      order_id: 'order-recurring',
      subscription_id: 'subscription-123',
      provider: 'paystack',
      provider_subscription_id: 'SUB_test',
      provider_subscription_token: 'TOKEN_test',
      provider_plan_id: 'PLN_test',
      provider_customer_email: 'buyer@example.test',
      provider_next_billing_at: '2027-01-10T00:00:00.000Z',
    });
  });

  it('ignores orders that are not managed-plan checkouts', async () => {
    const activated = await activateManagedPlanSubscription({
      id: 'ordinary-order',
      user_id: 'user-123',
      metadata: { source: 'portal' },
    });

    expect(activated).toBe(false);
    expect(mocks.createAdminSupabaseClient).not.toHaveBeenCalled();
  });

  it('rejects incomplete managed-plan order metadata', async () => {
    await expect(activateManagedPlanSubscription({
      id: 'bad-order',
      user_id: 'user-123',
      metadata: { source: 'managed_plan' },
    })).rejects.toThrow('Managed plan order metadata is incomplete.');
  });
});

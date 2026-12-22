import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getVerifiedUser: vi.fn(),
  createAdminSupabaseClient: vi.fn(),
  getPaymentProvider: vi.fn(),
  createRecurringPaymentPlan: vi.fn(),
  getManagedPlan: vi.fn(),
}));

vi.mock('@/lib/supabase-auth', () => ({ getVerifiedUser: mocks.getVerifiedUser }));
vi.mock('@/lib/supabase-admin', () => ({ createAdminSupabaseClient: mocks.createAdminSupabaseClient }));
vi.mock('@/lib/payments/providers', () => ({
  getPaymentProvider: mocks.getPaymentProvider,
  createRecurringPaymentPlan: mocks.createRecurringPaymentPlan,
}));
vi.mock('@/lib/billing/managed-plans', () => ({ getManagedPlan: mocks.getManagedPlan }));

import { GET, POST } from '@/app/api/billing/managed-plans/route';

const prices = {
  starter_ops: { launch: 120_000, monthly: 30_000, quarterly: 90_000, yearly: 360_000 },
  managed_growth: { launch: 216_000, monthly: 70_000, quarterly: 210_000, yearly: 840_000 },
} as const;

function plan(planKey: 'starter_ops' | 'managed_growth', interval: 'monthly' | 'quarterly' | 'yearly', stage: 'launch' | 'standard') {
  const amount = stage === 'launch' ? prices[planKey].launch : prices[planKey][interval];
  return {
    id: planKey === 'starter_ops' ? '11111111-1111-4111-8111-111111111111' : '22222222-2222-4222-8222-222222222222',
    name: planKey === 'starter_ops' ? 'Starter Ops' : 'Managed Growth',
    slug: planKey,
    amount,
    currency: 'NGN',
    interval,
    pricingStage: stage,
    metadata: { plan_key: planKey, pricing_stage: stage },
  };
}

type FeeQuery = {
  select: (...args: unknown[]) => FeeQuery;
  eq: (...args: unknown[]) => FeeQuery;
  lte: (...args: unknown[]) => FeeQuery;
  or: (...args: unknown[]) => FeeQuery;
  order: (...args: unknown[]) => FeeQuery;
  limit: (...args: unknown[]) => FeeQuery;
  maybeSingle: () => Promise<{ data: { percentage_fee: number; fixed_fee: number; fee_cap: null; pass_to_customer: boolean }; error: null }>;
};

function createAdmin(feePassToCustomer = true) {
  const state = {
    feeRule: { percentage_fee: 7.5, fixed_fee: 0, fee_cap: null, pass_to_customer: feePassToCustomer },
    order: {
      id: '33333333-3333-4333-8333-333333333333',
      status: 'pending',
      total: 0,
      provider_reference: 'HS-PAYSTACK-TEST',
      payment_authorization_url: null as string | null,
      payment_initialized_at: null as string | null,
      metadata: {} as Record<string, unknown>,
    },
    rpcArgs: [] as Array<{ name: string; args: Record<string, unknown> }>,
  };

  const client = {
    from: vi.fn((table: string) => {
      if (table === 'billing_payment_fee_rules') {
        const query: FeeQuery = {
          select: (..._args: unknown[]) => query,
          eq: (..._args: unknown[]) => query,
          lte: (..._args: unknown[]) => query,
          or: (..._args: unknown[]) => query,
          order: (..._args: unknown[]) => query,
          limit: (..._args: unknown[]) => query,
          maybeSingle: async () => ({ data: state.feeRule, error: null }),
        };
        return query;
      }
      if (table === 'billing_products') {
        return {
          update: vi.fn(() => ({
            eq: vi.fn(async () => ({ error: null })),
          })),
        };
      }
      if (table === 'billing_orders') {
        let selected = '';
        let updateValues: Record<string, unknown> | null = null;
        type OrderQueryResult = { id?: string; status?: string; payment_authorization_url?: string | null } | null;
        type OrderQuery = {
          select: (columns: string) => OrderQuery;
          eq: (...args: unknown[]) => OrderQuery;
          is: (...args: unknown[]) => OrderQuery;
          or: (...args: unknown[]) => OrderQuery;
          single: () => Promise<{ data: typeof state.order; error: null }>;
          maybeSingle: () => Promise<{ data: OrderQueryResult; error: null }>;
          update: (values: Record<string, unknown>) => OrderQuery;
        };
        const query = {} as OrderQuery;
        query.select = vi.fn((columns: string) => { selected = columns; return query; });
        query.eq = vi.fn(() => query);
        query.is = vi.fn(() => query);
        query.or = vi.fn(() => query);
        query.single = vi.fn(async () => ({ data: { ...state.order }, error: null }));
        query.maybeSingle = vi.fn(async () => {
          if (selected === 'status,payment_authorization_url') {
            return { data: { status: state.order.status, payment_authorization_url: state.order.payment_authorization_url }, error: null };
          }
          if (updateValues?.metadata) {
            Object.assign(state.order, updateValues);
            return { data: { id: state.order.id }, error: null };
          }
          if (updateValues?.payment_authorization_url) {
            Object.assign(state.order, updateValues);
            return { data: { id: state.order.id }, error: null };
          }
          if (updateValues?.payment_initialized_at) {
            if (state.order.payment_initialized_at) return { data: null, error: null };
            Object.assign(state.order, updateValues);
            return { data: { id: state.order.id }, error: null };
          }
          return { data: null, error: null };
        });
        query.update = vi.fn((values: Record<string, unknown>) => { updateValues = values; return query; });
        return query;
      }
      throw new Error(`Unexpected table: ${table}`);
    }),
    rpc: vi.fn((name: string, args: Record<string, unknown>) => {
      state.rpcArgs.push({ name, args });
      state.order.total = Number(args.p_metadata && (args.p_metadata as Record<string, unknown>).total_amount);
      if (!state.order.metadata || Object.keys(state.order.metadata).length === 0) {
        state.order.metadata = { ...(args.p_metadata as Record<string, unknown>) };
      }
      return {
        single: vi.fn(async () => ({
          data: { order_id: state.order.id, invoice_number: 'HS-2026-TEST' },
          error: null,
        })),
      };
    }),
  };
  return { client, state };
}

const provider = {
  name: 'paystack',
  isConfigured: vi.fn(() => true),
  initialize: vi.fn(async () => ({ authorizationUrl: 'https://payments.example.test/authorize' })),
};

function checkoutRequest(body: Record<string, unknown>) {
  return new Request('https://hostsuite.test/api/billing/managed-plans', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer test-user-token' },
    body: JSON.stringify(body),
  });
}

function checkoutBody(overrides: Record<string, unknown> = {}) {
  return {
    planKey: 'starter_ops',
    interval: 'yearly',
    autoRenew: false,
    termsAccepted: true,
    recurringConsent: false,
    infrastructureChoice: 'standard',
    idempotencyKey: '44444444-4444-4444-8444-444444444444',
    ...overrides,
  };
}

describe('managed-plan pricing and checkout route', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getVerifiedUser.mockResolvedValue({ user: { id: 'user-123', email: 'buyer@example.test' } });
    mocks.getPaymentProvider.mockReturnValue(provider);
    mocks.createRecurringPaymentPlan.mockResolvedValue('RCP_test_plan');
    provider.isConfigured.mockReturnValue(true);
    provider.initialize.mockResolvedValue({ authorizationUrl: 'https://payments.example.test/authorize' });
  });

  it.each([
    ['starter_ops', 'launch', 'yearly', 120_000],
    ['managed_growth', 'launch', 'yearly', 216_000],
    ['starter_ops', 'standard', 'monthly', 30_000],
    ['starter_ops', 'standard', 'quarterly', 90_000],
    ['starter_ops', 'standard', 'yearly', 360_000],
    ['managed_growth', 'standard', 'monthly', 70_000],
    ['managed_growth', 'standard', 'quarterly', 210_000],
    ['managed_growth', 'standard', 'yearly', 840_000],
  ] as const)('returns the correct %s %s %s catalogue price and 7.5% fee', async (key, stage, interval, amount) => {
    const admin = createAdmin(true);
    mocks.createAdminSupabaseClient.mockReturnValue(admin.client);
    mocks.getManagedPlan.mockResolvedValue(plan(key, interval, stage));

    const response = await GET(new Request(`https://hostsuite.test/api/billing/managed-plans?plan=${key}&interval=${interval}`));
    const result = await response.json();

    expect(response.status).toBe(200);
    expect(result.amount).toBe(amount);
    expect(result.pricingStage).toBe(stage);
    expect(result.checkoutFeeAmount).toBe(amount * 0.075);
    expect(result.totalAmount).toBe(amount * 1.075);
  });

  it('does not add the 7.5% fee when the active rule is not passed to the customer', async () => {
    const admin = createAdmin(false);
    mocks.createAdminSupabaseClient.mockReturnValue(admin.client);
    mocks.getManagedPlan.mockResolvedValue(plan('starter_ops', 'yearly', 'launch'));

    const response = await GET(new Request('https://hostsuite.test/api/billing/managed-plans?plan=starter_ops&interval=yearly'));
    const result = await response.json();

    expect(response.status).toBe(200);
    expect(result.checkoutFeeRatePct).toBe(0);
    expect(result.checkoutFeeAmount).toBe(0);
    expect(result.totalAmount).toBe(120_000);
  });

  it('rejects launch auto-renew before creating an order or contacting the provider', async () => {
    const admin = createAdmin(true);
    mocks.createAdminSupabaseClient.mockReturnValue(admin.client);
    mocks.getManagedPlan.mockResolvedValue(plan('starter_ops', 'yearly', 'launch'));

    const response = await POST(checkoutRequest(checkoutBody({ autoRenew: true, recurringConsent: true })));
    const result = await response.json();

    expect(response.status).toBe(400);
    expect(result.error).toContain('one-time annual payment');
    expect(admin.client.rpc).not.toHaveBeenCalled();
    expect(provider.initialize).not.toHaveBeenCalled();
  });

  it('rejects standard auto-renew when recurring consent is missing', async () => {
    const admin = createAdmin(true);
    mocks.createAdminSupabaseClient.mockReturnValue(admin.client);

    const response = await POST(checkoutRequest(checkoutBody({ autoRenew: true, recurringConsent: false })));

    expect(response.status).toBe(400);
    expect(admin.client.rpc).not.toHaveBeenCalled();
    expect(provider.initialize).not.toHaveBeenCalled();
  });

  it('creates a one-time launch order with the correct fee total and initializes a mocked payment', async () => {
    const admin = createAdmin(true);
    mocks.createAdminSupabaseClient.mockReturnValue(admin.client);
    mocks.getManagedPlan.mockResolvedValue(plan('starter_ops', 'yearly', 'launch'));

    const response = await POST(checkoutRequest(checkoutBody()));
    const result = await response.json();
    const metadata = admin.state.rpcArgs[0]?.args.p_metadata as Record<string, unknown>;

    expect(response.status).toBe(200);
    expect(result.orderId).toBe(admin.state.order.id);
    expect(metadata.term_amount).toBe(120_000);
    expect(metadata.checkout_fee_amount).toBe(9_000);
    expect(metadata.total_amount).toBe(129_000);
    expect(provider.initialize).toHaveBeenCalledTimes(1);
    expect(provider.initialize).toHaveBeenCalledWith(expect.objectContaining({ amount: 129_000, recurringPlanId: undefined }));
  });

  it('creates a one-time Managed Growth launch order with the correct fee total and initializes a mocked payment', async () => {
    const admin = createAdmin(true);
    mocks.createAdminSupabaseClient.mockReturnValue(admin.client);
    mocks.getManagedPlan.mockResolvedValue(plan('managed_growth', 'yearly', 'launch'));

    const response = await POST(checkoutRequest(checkoutBody({ planKey: 'managed_growth' })));
    const result = await response.json();
    const metadata = admin.state.rpcArgs[0]?.args.p_metadata as Record<string, unknown>;

    expect(response.status).toBe(200);
    expect(result.orderId).toBe(admin.state.order.id);
    expect(metadata.term_amount).toBe(216_000);
    expect(metadata.checkout_fee_amount).toBe(16_200);
    expect(metadata.total_amount).toBe(232_200);
    expect(metadata.auto_renew).toBe(false);
    expect(provider.initialize).toHaveBeenCalledTimes(1);
    expect(provider.initialize).toHaveBeenCalledWith(expect.objectContaining({ amount: 232_200, recurringPlanId: undefined }));
  });

  it.each([
    ['monthly', 70_000],
    ['quarterly', 210_000],
    ['yearly', 840_000],
  ] as const)('creates a standard Managed Growth %s order with recurring renewal disabled by default', async (interval, amount) => {
    const admin = createAdmin(true);
    mocks.createAdminSupabaseClient.mockReturnValue(admin.client);
    mocks.getManagedPlan.mockResolvedValue(plan('managed_growth', interval, 'standard'));

    const response = await POST(checkoutRequest(checkoutBody({ planKey: 'managed_growth', interval })));
    const metadata = admin.state.rpcArgs[0]?.args.p_metadata as Record<string, unknown>;

    expect(response.status).toBe(200);
    expect(metadata.term_amount).toBe(amount);
    expect(metadata.checkout_fee_amount).toBe(amount * 0.075);
    expect(metadata.total_amount).toBe(amount * 1.075);
    expect(metadata.auto_renew).toBe(false);
    expect(metadata.renewal_consent_at).toBeNull();
    expect(provider.initialize).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['monthly', 30_000],
    ['quarterly', 90_000],
    ['yearly', 360_000],
  ] as const)('creates a standard Starter Ops %s order with recurring renewal disabled by default', async (interval, amount) => {
    const admin = createAdmin(true);
    mocks.createAdminSupabaseClient.mockReturnValue(admin.client);
    mocks.getManagedPlan.mockResolvedValue(plan('starter_ops', interval, 'standard'));

    const response = await POST(checkoutRequest(checkoutBody({ interval })));
    const metadata = admin.state.rpcArgs[0]?.args.p_metadata as Record<string, unknown>;

    expect(response.status).toBe(200);
    expect(metadata.term_amount).toBe(amount);
    expect(metadata.checkout_fee_amount).toBe(amount * 0.075);
    expect(metadata.total_amount).toBe(amount * 1.075);
    expect(metadata.auto_renew).toBe(false);
    expect(metadata.renewal_consent_at).toBeNull();
    expect(provider.initialize).toHaveBeenCalledTimes(1);
  });

  it('blocks another payment attempt when the prior provider initialization is uncertain', async () => {
    const admin = createAdmin(true);
    admin.state.order.metadata = { payment_initialization_uncertain: true };
    mocks.createAdminSupabaseClient.mockReturnValue(admin.client);
    mocks.getManagedPlan.mockResolvedValue(plan('starter_ops', 'yearly', 'launch'));

    const response = await POST(checkoutRequest(checkoutBody()));

    expect(response.status).toBe(409);
    expect(provider.initialize).not.toHaveBeenCalled();
    expect(mocks.createRecurringPaymentPlan).not.toHaveBeenCalled();
  });

  it('creates a recurring plan only after explicit consent and passes its ID to payment initialization', async () => {
    const admin = createAdmin(true);
    mocks.createAdminSupabaseClient.mockReturnValue(admin.client);
    mocks.getManagedPlan.mockResolvedValue(plan('managed_growth', 'monthly', 'standard'));

    const response = await POST(checkoutRequest(checkoutBody({
      planKey: 'managed_growth',
      interval: 'monthly',
      autoRenew: true,
      recurringConsent: true,
    })));
    const metadata = admin.state.rpcArgs[0]?.args.p_metadata as Record<string, unknown>;

    expect(response.status).toBe(200);
    expect(mocks.createRecurringPaymentPlan).toHaveBeenCalledTimes(1);
    expect(metadata.auto_renew).toBe(true);
    expect(metadata.renewal_consent_at).toEqual(expect.any(String));
    expect(admin.state.order.metadata.provider_plan_id).toBe('RCP_test_plan');
    expect(provider.initialize).toHaveBeenCalledWith(expect.objectContaining({ recurringPlanId: 'RCP_test_plan' }));
  });

  it('creates a recurring provider plan only once for duplicate checkout submissions', async () => {
    const admin = createAdmin(true);
    mocks.createAdminSupabaseClient.mockReturnValue(admin.client);
    mocks.getManagedPlan.mockResolvedValue(plan('managed_growth', 'monthly', 'standard'));

    const body = checkoutBody({
      planKey: 'managed_growth',
      interval: 'monthly',
      autoRenew: true,
      recurringConsent: true,
    });
    const first = await POST(checkoutRequest(body));
    const second = await POST(checkoutRequest(body));

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(mocks.createRecurringPaymentPlan).toHaveBeenCalledTimes(1);
    expect(provider.initialize).toHaveBeenCalledTimes(1);
    expect(provider.initialize).toHaveBeenCalledWith(expect.objectContaining({
      recurringPlanId: 'RCP_test_plan',
    }));
    expect(admin.state.order.metadata.provider_plan_id).toBe('RCP_test_plan');
  });

  it('reuses the same pending order and saved authorization URL on duplicate submission', async () => {
    const admin = createAdmin(true);
    mocks.createAdminSupabaseClient.mockReturnValue(admin.client);
    mocks.getManagedPlan.mockResolvedValue(plan('starter_ops', 'yearly', 'launch'));

    const body = checkoutBody();
    const first = await POST(checkoutRequest(body));
    const second = await POST(checkoutRequest(body));
    const firstResult = await first.json();
    const secondResult = await second.json();

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(firstResult.orderId).toBe(secondResult.orderId);
    expect(secondResult.authorizationUrl).toBe(firstResult.authorizationUrl);
    expect(admin.client.rpc).toHaveBeenCalledTimes(2);
    expect(provider.initialize).toHaveBeenCalledTimes(1);
  });
});

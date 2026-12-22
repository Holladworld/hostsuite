import crypto from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  createAdminSupabaseClient: vi.fn(),
  processFlutterwaveManagedPlanEvent: vi.fn(),
  findFlutterwaveSubscriptionByTransaction: vi.fn(),
}));

vi.mock('@/lib/supabase-admin', () => ({ createAdminSupabaseClient: mocks.createAdminSupabaseClient }));
vi.mock('@/lib/billing/managed-plan-webhook-events', () => ({
  processFlutterwaveManagedPlanEvent: mocks.processFlutterwaveManagedPlanEvent,
  findFlutterwaveSubscriptionByTransaction: mocks.findFlutterwaveSubscriptionByTransaction,
}));
vi.mock('@/lib/services/provisioning', () => ({ provisionServiceInstance: vi.fn() }));
vi.mock('@/lib/billing/managed-plan-settlement', () => ({ activateManagedPlanSubscription: vi.fn() }));

import { POST } from '@/app/api/billing/flutterwave/webhook/route';

function makeAdmin(orderStatus = 'pending', orderMetadata: Record<string, unknown> = {}) {
  const state = {
    orderUpdates: [] as Array<Record<string, unknown>>,
    invoiceUpdates: [] as Array<Record<string, unknown>>,
    rpcCalls: [] as Array<{ name: string; args: Record<string, unknown> }>,
  };
  const orderRead = {
    select: vi.fn(() => orderRead),
    eq: vi.fn(() => orderRead),
    maybeSingle: vi.fn(async () => ({
      data: {
        id: 'order-123',
        user_id: 'user-123',
        total: 129000,
        currency: 'NGN',
        metadata: orderMetadata,
        status: orderStatus,
        paid_at: null,
        provider: 'flutterwave',
      },
      error: null,
    })),
  };
  const orderUpdate = {
    eq: vi.fn(async () => ({ error: null })),
  };
  const invoiceUpdate = {
    eq: vi.fn(async () => ({ error: null })),
  };
  const client = {
    rpc: vi.fn(async (name: string, args: Record<string, unknown>) => {
      state.rpcCalls.push({ name, args });
      return { data: name === 'claim_billing_webhook_event' ? 'claimed' : null, error: null };
    }),
    from: vi.fn((table: string) => {
      if (table === 'billing_orders') {
        return {
          select: orderRead.select,
          eq: orderRead.eq,
          maybeSingle: orderRead.maybeSingle,
          update: vi.fn((values: Record<string, unknown>) => {
            state.orderUpdates.push(values);
            return orderUpdate;
          }),
        };
      }
      if (table === 'billing_invoices') {
        return {
          update: vi.fn((values: Record<string, unknown>) => {
            state.invoiceUpdates.push(values);
            return invoiceUpdate;
          }),
        };
      }
      throw new Error(`Unexpected table: ${table}`);
    }),
  };
  return { client, state };
}

function webhookRequest(status: string, signatureHeader: 'verif-hash' | 'flutterwave-signature' = 'verif-hash') {
  const body = JSON.stringify({
    id: 'event-123',
    type: 'charge.completed',
    data: {
      id: 456,
      tx_ref: 'HS-FLUTTERWAVE-order-123',
      status,
    },
  });
  const signature = signatureHeader === 'verif-hash'
    ? 'test-secret-hash'
    : crypto.createHmac('sha256', 'test-secret-hash').update(body).digest('base64');
  return new Request('https://hostsuite.test/api/billing/flutterwave/webhook', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      [signatureHeader]: signature,
    },
    body,
  });
}

function verifiedResponse(status: string, amount = 129000) {
  return new Response(JSON.stringify({
    status: 'success',
    data: {
      id: 456,
      tx_ref: 'HS-FLUTTERWAVE-order-123',
      status,
      amount,
      currency: 'NGN',
      meta: { order_id: 'order-123', user_id: 'user-123' },
    },
  }), { status: 200, headers: { 'content-type': 'application/json' } });
}

describe('Flutterwave webhook payment-state handling', () => {
  beforeEach(() => {
    process.env.FLW_SECRET_HASH = 'test-secret-hash';
    process.env.FLW_SECRET_KEY = 'flutterwave-test-secret';
    mocks.processFlutterwaveManagedPlanEvent.mockResolvedValue(false);
    mocks.findFlutterwaveSubscriptionByTransaction.mockResolvedValue('flw-subscription-789');
  });

  afterEach(() => {
    delete process.env.FLW_SECRET_HASH;
    delete process.env.FLW_SECRET_KEY;
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it('does not mark a pending verified transaction failed or void its invoice', async () => {
    const admin = makeAdmin();
    mocks.createAdminSupabaseClient.mockReturnValue(admin.client);
    vi.stubGlobal('fetch', vi.fn(async () => verifiedResponse('pending')));

    const response = await POST(webhookRequest('pending'));

    expect(response.status).toBe(500);
    expect(admin.state.orderUpdates).toHaveLength(0);
    expect(admin.state.invoiceUpdates).toHaveLength(0);
    expect(admin.state.rpcCalls).toContainEqual(expect.objectContaining({
      name: 'finish_billing_webhook_event',
      args: expect.objectContaining({ p_success: false }),
    }));
  });

  it('marks an explicitly failed verified transaction failed and voids its invoice', async () => {
    const admin = makeAdmin();
    mocks.createAdminSupabaseClient.mockReturnValue(admin.client);
    vi.stubGlobal('fetch', vi.fn(async () => verifiedResponse('failed')));

    const response = await POST(webhookRequest('failed'));

    expect(response.status).toBe(200);
    expect(admin.state.orderUpdates).toContainEqual({ status: 'failed' });
    expect(admin.state.invoiceUpdates).toContainEqual({ status: 'void' });
    expect(admin.state.rpcCalls).toContainEqual(expect.objectContaining({
      name: 'finish_billing_webhook_event',
      args: expect.objectContaining({ p_success: true }),
    }));
  });

  it('requires an exact verified amount before settling a payment', async () => {
    const admin = makeAdmin();
    mocks.createAdminSupabaseClient.mockReturnValue(admin.client);
    vi.stubGlobal('fetch', vi.fn(async () => verifiedResponse('successful', 128999)));

    const response = await POST(webhookRequest('successful'));
    const result = await response.json();

    expect(response.status).toBe(200);
    expect(result.reconciliation).toBe('required');
    expect(admin.state.orderUpdates).toContainEqual(expect.objectContaining({
      metadata: expect.objectContaining({
        needs_manual_reconciliation: true,
      }),
    }));
    expect(admin.state.rpcCalls).not.toContainEqual(expect.objectContaining({
      name: 'settle_verified_billing_order',
    }));
  });

  it('stores the provider subscription ID for an auto-renewing Flutterwave plan', async () => {
    const admin = makeAdmin('pending', {
      source: 'managed_plan',
      auto_renew: true,
      provider_plan_id: 'flw-plan-123',
      customer_email: 'client@example.com',
    });
    mocks.createAdminSupabaseClient.mockReturnValue(admin.client);
    const activate = await import('@/lib/billing/managed-plan-settlement');
    vi.mocked(activate.activateManagedPlanSubscription).mockResolvedValue(true);
    vi.stubGlobal('fetch', vi.fn(async () => verifiedResponse('successful')));

    const response = await POST(webhookRequest('successful'));

    expect(response.status).toBe(200);
    expect(mocks.findFlutterwaveSubscriptionByTransaction).toHaveBeenCalledWith(456, 'flutterwave-test-secret');
    expect(activate.activateManagedPlanSubscription).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'order-123', provider: 'flutterwave' }),
      expect.objectContaining({ id: 'flw-subscription-789', planId: 'flw-plan-123' }),
    );
  });

  it('accepts the HMAC-SHA256 flutterwave-signature format', async () => {
    const admin = makeAdmin();
    mocks.createAdminSupabaseClient.mockReturnValue(admin.client);
    vi.stubGlobal('fetch', vi.fn(async () => verifiedResponse('failed')));

    const response = await POST(webhookRequest('failed', 'flutterwave-signature'));

    expect(response.status).toBe(200);
    expect(admin.state.orderUpdates).toContainEqual({ status: 'failed' });
  });

  it('rejects an invalid webhook signature before touching billing records', async () => {
    const admin = makeAdmin();
    mocks.createAdminSupabaseClient.mockReturnValue(admin.client);
    const request = new Request('https://hostsuite.test/api/billing/flutterwave/webhook', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'flutterwave-signature': 'wrong' },
      body: JSON.stringify({ id: 'event-123', data: { id: 456, tx_ref: 'HS-FLUTTERWAVE-order-123' } }),
    });

    const response = await POST(request);

    expect(response.status).toBe(401);
    expect(mocks.createAdminSupabaseClient).not.toHaveBeenCalled();
  });
});

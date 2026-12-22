import { describe, expect, it, vi } from 'vitest';
import { claimPaymentInitialization, completePaymentInitialization, markPaymentInitializationUncertain, releasePaymentInitialization } from '../../lib/billing/payment-initialization';
import type { createAdminSupabaseClient } from '../../lib/supabase-admin';

function mockAdmin(responses: Array<{ data: unknown; error: unknown }>) {
  const query: Record<string, unknown> = {};
  for (const method of ['update', 'eq', 'is', 'or', 'select']) {
    query[method] = vi.fn(() => query);
  }
  query.maybeSingle = vi.fn(async () => responses.shift() ?? { data: null, error: null });
  query.then = undefined;
  const admin = { from: vi.fn(() => query) };
  return { admin: admin as unknown as ReturnType<typeof createAdminSupabaseClient>, query, adminMock: admin };
}

describe('payment initialization lease', () => {
  it('atomically claims a pending order with no authorization URL', async () => {
    const { admin, query } = mockAdmin([{ data: { id: 'order-1' }, error: null }]);
    const result = await claimPaymentInitialization(admin, 'order-1');

    expect(result.status).toBe('claimed');
    if (result.status === 'claimed') expect(result.claimAt).toEqual(expect.any(String));
    expect(query.update).toHaveBeenCalledWith(expect.objectContaining({ payment_initialized_at: expect.any(String) }));
    expect(query.is).toHaveBeenCalledWith('payment_authorization_url', null);
    expect(query.or).toHaveBeenCalledWith(expect.stringContaining('payment_initialized_at.is.null'));
  });

  it('reuses the existing authorization URL when another request already completed initialization', async () => {
    const { admin } = mockAdmin([
      { data: null, error: null },
      { data: { status: 'pending', payment_authorization_url: 'https://pay.example/session' }, error: null },
    ]);
    await expect(claimPaymentInitialization(admin, 'order-1')).resolves.toEqual({
      status: 'ready',
      authorizationUrl: 'https://pay.example/session',
    });
  });

  it('does not start a second provider request while a fresh lease is held', async () => {
    const { admin } = mockAdmin([
      { data: null, error: null },
      { data: { status: 'pending', payment_authorization_url: null }, error: null },
    ]);
    await expect(claimPaymentInitialization(admin, 'order-1')).resolves.toEqual({ status: 'busy' });
  });

  it('returns a URL persisted by a newer lease owner instead of overwriting it', async () => {
    const { admin } = mockAdmin([
      { data: null, error: null },
      { data: { payment_authorization_url: 'https://pay.example/session' }, error: null },
    ]);
    await expect(completePaymentInitialization(admin, 'order-1', '2026-12-22T10:00:00.000Z', 'https://pay.example/old'))
      .resolves.toBe('https://pay.example/session');
  });

  it('holds an uncertain provider initialization for operations reconciliation', async () => {
    const { admin, query } = mockAdmin([{ data: { id: 'order-1' }, error: null }]);
    await expect(markPaymentInitializationUncertain(
      admin,
      'order-1',
      '2026-12-22T10:00:00.000Z',
      { source: 'managed_plan' },
    )).resolves.toBeUndefined();

    expect(query.update).toHaveBeenCalledWith(expect.objectContaining({
      payment_initialized_at: expect.any(String),
      metadata: expect.objectContaining({
        source: 'managed_plan',
        payment_initialization_uncertain: true,
        payment_initialization_uncertain_at: expect.any(String),
      }),
    }));
    expect(query.eq).toHaveBeenCalledWith('payment_initialized_at', '2026-12-22T10:00:00.000Z');
  });

  it('releases only the lease owned by the failed request', async () => {
    const { admin, query } = mockAdmin([{ data: null, error: null }]);
    await expect(releasePaymentInitialization(admin, 'order-1', '2026-12-22T10:00:00.000Z')).resolves.toBeUndefined();
    expect(query.eq).toHaveBeenCalledWith('payment_initialized_at', '2026-12-22T10:00:00.000Z');
    expect(query.update).toHaveBeenCalledWith({ payment_initialized_at: null });
  });
});

import { afterEach, describe, expect, it, vi } from 'vitest';
import { getPaymentProvider } from '../../lib/payments/providers';

function jsonResponse(payload: unknown): Response {
  return new Response(JSON.stringify(payload), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

afterEach(() => {
  delete process.env.PAYSTACK_SECRET_KEY;
  delete process.env.FLW_SECRET_KEY;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('payment provider initialization safeguards', () => {
  it('bounds Paystack initialization and sends the exact order amount and reference', async () => {
    process.env.PAYSTACK_SECRET_KEY = 'paystack-test-secret';
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(new AbortController().signal);
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      expect(JSON.parse(String(init?.body))).toMatchObject({
        amount: 12900000,
        currency: 'NGN',
        reference: 'HS-PAYSTACK-test-reference',
        metadata: { order_id: 'order-123', user_id: 'user-123' },
      });
      expect(init?.signal).toBeInstanceOf(AbortSignal);
      return jsonResponse({ status: true, data: { authorization_url: 'https://paystack.test/authorize' } });
    });
    vi.stubGlobal('fetch', fetchMock);

    await expect(getPaymentProvider('paystack').initialize({
      email: 'buyer@example.test',
      amount: 129000,
      currency: 'NGN',
      reference: 'HS-PAYSTACK-test-reference',
      callbackUrl: 'https://hostsuite.test/checkout/success',
      orderId: 'order-123',
      userId: 'user-123',
    })).resolves.toEqual({ authorizationUrl: 'https://paystack.test/authorize' });

    expect(timeout).toHaveBeenCalledWith(20_000);
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it('bounds Flutterwave initialization and sends the exact order amount and reference', async () => {
    process.env.FLW_SECRET_KEY = 'flutterwave-test-secret';
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(new AbortController().signal);
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      expect(JSON.parse(String(init?.body))).toMatchObject({
        tx_ref: 'HS-FLUTTERWAVE-test-reference',
        amount: 129000,
        currency: 'NGN',
        meta: { order_id: 'order-456', user_id: 'user-456' },
      });
      expect(init?.signal).toBeInstanceOf(AbortSignal);
      return jsonResponse({ status: 'success', data: { link: 'https://flutterwave.test/authorize' } });
    });
    vi.stubGlobal('fetch', fetchMock);

    await expect(getPaymentProvider('flutterwave').initialize({
      email: 'buyer@example.test',
      amount: 129000,
      currency: 'NGN',
      reference: 'HS-FLUTTERWAVE-test-reference',
      callbackUrl: 'https://hostsuite.test/checkout/success',
      orderId: 'order-456',
      userId: 'user-456',
    })).resolves.toEqual({ authorizationUrl: 'https://flutterwave.test/authorize' });

    expect(timeout).toHaveBeenCalledWith(20_000);
    expect(fetchMock).toHaveBeenCalledOnce();
  });
});

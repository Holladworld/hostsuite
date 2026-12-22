import type { PaymentInitializeInput, PaymentInitializeResult, PaymentProvider, PaymentProviderName } from './types';

function parseProviderResponse(raw: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : { message: raw || 'Empty or invalid JSON response' };
  } catch {
    return { message: raw || 'Empty or invalid JSON response' };
  }
}

function providerResponseError(provider: string, httpStatus: number, result: Record<string, unknown>) {
  const data = result.data && typeof result.data === 'object'
    ? result.data as Record<string, unknown>
    : {};
  const providerMessage = typeof result.message === 'string'
    ? result.message
    : typeof data.message === 'string' ? data.message : 'No error message returned';
  const providerStatus = typeof result.status === 'string' ? result.status : String(result.status ?? 'unknown');
  return new Error(`${provider.toUpperCase()} initialization failed (HTTP ${httpStatus}; provider status: ${providerStatus}): ${providerMessage}`);
}

class PaystackProvider implements PaymentProvider {
  readonly name = 'paystack' as const;
  isConfigured() { return Boolean(process.env.PAYSTACK_SECRET_KEY); }

  async initialize(input: PaymentInitializeInput): Promise<PaymentInitializeResult> {
    const secret = process.env.PAYSTACK_SECRET_KEY;
    if (!secret) throw new Error('PAYMENT_PROVIDER_NOT_CONFIGURED');
    const payload: Record<string, unknown> = {
      email: input.email,
      amount: Math.round(input.amount * 100),
      currency: input.currency,
      reference: input.reference,
      callback_url: input.callbackUrl,
      metadata: { order_id: input.orderId, user_id: input.userId },
    };
    if (input.recurringPlanId) payload.plan = input.recurringPlanId;
    const response = await fetch('https://api.paystack.co/transaction/initialize', {
      method: 'POST',
      headers: { Authorization: `Bearer ${secret}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      cache: 'no-store',
      signal: AbortSignal.timeout(20_000),
    });
    const rawResponse = await response.text();
    const result = parseProviderResponse(rawResponse);
    const data = result.data && typeof result.data === 'object'
      ? result.data as Record<string, unknown>
      : {};
    const authorizationUrl = typeof data.authorization_url === 'string' ? data.authorization_url : '';
    if (!response.ok || !result.status || !authorizationUrl) {
      throw providerResponseError('Paystack', response.status, result);
    }
    return { authorizationUrl };
  }
}

class FlutterwaveProvider implements PaymentProvider {
  readonly name = 'flutterwave' as const;
  isConfigured() { return Boolean(process.env.FLW_SECRET_KEY); }

  async initialize(input: PaymentInitializeInput): Promise<PaymentInitializeResult> {
    const secret = process.env.FLW_SECRET_KEY;
    if (!secret) throw new Error('PAYMENT_PROVIDER_NOT_CONFIGURED');
    const payload: Record<string, unknown> = {
      tx_ref: input.reference,
      amount: input.amount,
      currency: input.currency,
      redirect_url: input.callbackUrl,
      customer: { email: input.email },
      meta: { order_id: input.orderId, user_id: input.userId },
    };
    if (input.recurringPlanId) payload.payment_plan = Number(input.recurringPlanId);
    const response = await fetch('https://api.flutterwave.com/v3/payments', {
      method: 'POST',
      headers: { Authorization: `Bearer ${secret}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      cache: 'no-store',
      signal: AbortSignal.timeout(20_000),
    });
    const rawResponse = await response.text();
    const result = parseProviderResponse(rawResponse);
    const data = result.data && typeof result.data === 'object'
      ? result.data as Record<string, unknown>
      : {};
    const authorizationUrl = typeof data.link === 'string' ? data.link : '';
    if (!response.ok || result.status !== 'success' || !authorizationUrl) {
      throw providerResponseError('Flutterwave', response.status, result);
    }
    return { authorizationUrl };
  }
}

const providers: Record<string, PaymentProvider> = {
  paystack: new PaystackProvider(),
  flutterwave: new FlutterwaveProvider(),
};

export function getPaymentProvider(name = process.env.PAYMENT_PROVIDER || 'paystack'): PaymentProvider {
  const provider = providers[name.toLowerCase()];
  if (!provider) throw new Error(`Unsupported payment provider: ${name}`);
  return provider;
}

/** Creates a reusable provider plan. Plan IDs are stored against the catalogue product, never sent by the browser. */
export async function createRecurringPaymentPlan(input: {
  provider: PaymentProviderName;
  name: string;
  amount: number;
  currency: string;
  interval: 'monthly' | 'quarterly' | 'yearly';
}): Promise<string> {
  if (input.provider === 'paystack') {
    const secret = process.env.PAYSTACK_SECRET_KEY;
    if (!secret) throw new Error('PAYMENT_PROVIDER_NOT_CONFIGURED');
    const response = await fetch('https://api.paystack.co/plan', {
      method: 'POST',
      headers: { Authorization: `Bearer ${secret}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: `HostSuite ${input.name} (${input.interval})`,
        amount: Math.round(input.amount * 100),
        currency: input.currency,
        interval: input.interval === 'yearly' ? 'annually' : input.interval === 'quarterly' ? 'quarterly' : 'monthly',
        send_invoices: false,
        send_sms: false,
      }),
      cache: 'no-store',
      signal: AbortSignal.timeout(20_000),
    });
    const result = await response.json();
    if (!response.ok || !result.status || typeof result.data?.plan_code !== 'string') {
      throw new Error('RECURRING_PLAN_CREATION_FAILED');
    }
    return result.data.plan_code;
  }

  const secret = process.env.FLW_SECRET_KEY;
  if (!secret) throw new Error('PAYMENT_PROVIDER_NOT_CONFIGURED');
  const response = await fetch('https://api.flutterwave.com/v3/payment-plans', {
    method: 'POST',
    headers: { Authorization: `Bearer ${secret}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: `HostSuite ${input.name} (${input.interval})`,
      amount: input.amount,
      currency: input.currency,
      interval: input.interval,
    }),
    cache: 'no-store',
    signal: AbortSignal.timeout(20_000),
  });
  const result = await response.json();
  if (!response.ok || result.status !== 'success' || result.data?.id == null) {
    throw new Error('RECURRING_PLAN_CREATION_FAILED');
  }
  return String(result.data.id);
}

export function getAvailablePaymentProviders(): PaymentProviderName[] {
  return (Object.values(providers) as PaymentProvider[]).filter((provider) => provider.isConfigured()).map((provider) => provider.name);
}

export function getPaymentProviderStatus() {
  const provider = getPaymentProvider();
  return { provider: provider.name, configured: provider.isConfigured() };
}

/** Provider failures that may have occurred after a transaction was created. */
export function isAmbiguousPaymentInitializationError(error: unknown): boolean {
  if (error instanceof DOMException && (error.name === 'TimeoutError' || error.name === 'AbortError')) return true;
  if (error instanceof TypeError) return true;
  if (!(error instanceof Error)) return false;
  return /\\(HTTP 5\\d\\d;/.test(error.message) || /duplicate.{0,40}reference/i.test(error.message);
}

import { createAdminSupabaseClient } from '@/lib/supabase-admin';

type AdminClient = ReturnType<typeof createAdminSupabaseClient>;

export type PaymentInitializationClaim =
  | { status: 'claimed'; claimAt: string }
  | { status: 'ready'; authorizationUrl: string }
  | { status: 'busy' };

/**
 * Atomically reserves provider-session creation for one pending order.
 * A one-minute lease allows recovery if a Worker exits during initialization.
 */
export async function claimPaymentInitialization(
  admin: AdminClient,
  orderId: string,
): Promise<PaymentInitializationClaim> {
  const now = Date.now();
  const claimAt = new Date(now).toISOString();
  const staleBefore = new Date(now - 60_000).toISOString();

  const { data: claimed, error: claimError } = await admin
    .from('billing_orders')
    .update({ payment_initialized_at: claimAt })
    .eq('id', orderId)
    .eq('status', 'pending')
    .is('payment_authorization_url', null)
    .or(`payment_initialized_at.is.null,payment_initialized_at.lt.${staleBefore}`)
    .select('id')
    .maybeSingle();

  if (claimError) throw claimError;
  if (claimed) return { status: 'claimed', claimAt };

  const { data: current, error: lookupError } = await admin
    .from('billing_orders')
    .select('status,payment_authorization_url')
    .eq('id', orderId)
    .maybeSingle();

  if (lookupError) throw lookupError;
  if (current?.status === 'pending' && current.payment_authorization_url) {
    return { status: 'ready', authorizationUrl: current.payment_authorization_url };
  }
  return { status: 'busy' };
}

/** Persist only while this request still owns the initialization lease. */
export async function completePaymentInitialization(
  admin: AdminClient,
  orderId: string,
  claimAt: string,
  authorizationUrl: string,
): Promise<string> {
  const { data: saved, error } = await admin
    .from('billing_orders')
    .update({ payment_authorization_url: authorizationUrl })
    .eq('id', orderId)
    .eq('status', 'pending')
    .eq('payment_initialized_at', claimAt)
    .select('id')
    .maybeSingle();

  if (error) throw error;
  if (saved) return authorizationUrl;

  const { data: current, error: lookupError } = await admin
    .from('billing_orders')
    .select('payment_authorization_url')
    .eq('id', orderId)
    .maybeSingle();
  if (lookupError) throw lookupError;
  if (current?.payment_authorization_url) return current.payment_authorization_url;
  throw new Error('PAYMENT_INITIALIZATION_LEASE_LOST');
}

/** Release a failed initialization attempt without disturbing a newer claim. */
export async function releasePaymentInitialization(
  admin: AdminClient,
  orderId: string,
  claimAt: string,
): Promise<void> {
  const { error } = await admin
    .from('billing_orders')
    .update({ payment_initialized_at: null })
    .eq('id', orderId)
    .eq('status', 'pending')
    .eq('payment_initialized_at', claimAt);
  if (error) throw error;
}

/**
 * Keep an ambiguous provider response from being retried with the same unique
 * provider reference. Operations must reconcile the provider dashboard before
 * clearing this state and allowing another initialization attempt.
 */
export async function markPaymentInitializationUncertain(
  admin: AdminClient,
  orderId: string,
  claimAt: string,
  metadata: unknown,
): Promise<void> {
  const currentMetadata = metadata && typeof metadata === 'object' && !Array.isArray(metadata)
    ? metadata as Record<string, unknown>
    : {};
  const holdUntil = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
  const { data, error } = await admin
    .from('billing_orders')
    .update({
      payment_initialized_at: holdUntil,
      metadata: {
        ...currentMetadata,
        payment_initialization_uncertain: true,
        payment_initialization_uncertain_at: new Date().toISOString(),
      },
    })
    .eq('id', orderId)
    .eq('status', 'pending')
    .eq('payment_initialized_at', claimAt)
    .select('id')
    .maybeSingle();

  if (error) throw error;
  if (!data) throw new Error('PAYMENT_INITIALIZATION_LEASE_LOST');
}

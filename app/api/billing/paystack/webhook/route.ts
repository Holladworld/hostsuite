import { NextResponse } from 'next/server';
import crypto from 'node:crypto';
import { createAdminSupabaseClient } from '@/lib/supabase-admin';
import { provisionServiceInstance } from '@/lib/services/provisioning';
import { activateManagedPlanSubscription } from '@/lib/billing/managed-plan-settlement';
import { markManagedPlanRenewalFailed, recordManagedPlanRenewal } from '@/lib/billing/managed-plan-renewal';
import { hasExactVerifiedOrderMetadata } from '@/lib/billing/verified-payment-binding';

export const runtime = 'nodejs';

type ProviderWebhookData = {
  [key: string]: unknown;
  id?: string | number;
  reference?: string;
  tx_ref?: string;
  invoice_code?: string;
  status?: string;
  amount?: number | string;
  currency?: string;
  processor_response?: string;
  customer?: { email?: string };
  plan?: { id?: string | number; plan_code?: string };
  subscription?: ProviderWebhookData;
  subscription_id?: string | number;
  transaction?: { reference?: string; status?: string };
  subscription_code?: string;
  email_token?: string;
  next_payment_date?: string;
  paid?: boolean;
  paid_at?: string;
  description?: string;
  message?: string;
  meta?: Record<string, unknown>;
  metadata?: Record<string, unknown>;
};


function validSignature(rawBody: string, signature: string | null, secret: string) {
  if (!signature) return false;
  const expected = crypto.createHmac('sha512', secret).update(rawBody).digest('hex');
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(signature, 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

async function markWebhookProcessed(admin: ReturnType<typeof createAdminSupabaseClient>, provider: 'paystack', eventId: string) {
  const { error } = await admin.from('billing_webhook_events').update({ processed: true, processed_at: new Date().toISOString(), processing_started_at: null }).eq('provider', provider).eq('event_id', eventId);
  if (error) throw error;
}

export async function POST(request: Request) {
  const secret = process.env.PAYSTACK_SECRET_KEY;
  if (!secret) return NextResponse.json({ error: 'Payment provider is not configured.' }, { status: 503 });
  const rawBody = await request.text();
  if (!validSignature(rawBody, request.headers.get('x-paystack-signature'), secret)) return NextResponse.json({ error: 'Invalid webhook signature.' }, { status: 401 });

  try {
    const payload = JSON.parse(rawBody) as { event?: string; data?: ProviderWebhookData };
    const data = payload.data ?? {};
    const reference = typeof data.reference === 'string' ? data.reference : (typeof data.transaction?.reference === 'string' ? data.transaction.reference : null);
    const subscriptionData = data.subscription ?? data;
    const subscriptionCode = typeof subscriptionData.subscription_code === 'string' ? subscriptionData.subscription_code : null;
    const eventType = payload.event ?? 'unknown';
    const stableEventKey = reference ?? data.invoice_code ?? subscriptionCode ?? (data.id != null ? String(data.id) : null);
    if (!stableEventKey) return NextResponse.json({ error: 'Webhook event has no stable provider identifier.' }, { status: 400 });
    const eventId = `${eventType}:${stableEventKey}`;
    const admin = createAdminSupabaseClient();

    const { data: claimed, error: claimError } = await admin.rpc('claim_billing_webhook_event', {
      p_provider: 'paystack',
      p_event_id: eventId,
      p_event_type: eventType,
      p_payload: payload,
    });
    if (claimError) throw claimError;
    if (claimed !== true) {
      const { data: priorEvent, error: priorEventError } = await admin.from('billing_webhook_events')
        .select('processed').eq('provider', 'paystack').eq('event_id', eventId).maybeSingle();
      if (priorEventError) throw priorEventError;
      if (priorEvent?.processed) return NextResponse.json({ received: true, duplicate: true });
      // A live processing lease is not an acknowledgement. Ask the provider to retry.
      return NextResponse.json({ error: 'Webhook event is still being processed. Please retry.' }, { status: 409 });
    }

    if (payload.event === 'subscription.create') {
      const planCode = subscriptionData.plan?.plan_code ?? data.plan?.plan_code;
      const customerEmail = subscriptionData.customer?.email ?? data.customer?.email;
      const providerCode = subscriptionCode ?? (typeof data.subscription_code === 'string' ? data.subscription_code : null);
      const emailToken = subscriptionData.email_token ?? data.email_token;
      if (!providerCode || typeof planCode !== 'string' || typeof customerEmail !== 'string') {
        const { error: leaseError } = await admin.from('billing_webhook_events').update({ processing_started_at: null }).eq('provider', 'paystack').eq('event_id', eventId).eq('processed', false);
        if (leaseError) throw leaseError;
        return NextResponse.json({ error: 'Paystack subscription event is missing the details needed to link its mandate.' }, { status: 409 });
      }
      if (providerCode && typeof planCode === 'string' && typeof customerEmail === 'string') {
        const normalizedEmail = customerEmail.toLowerCase();
        const { data: orders, error } = await admin.from('billing_orders')
          .select('id,status,metadata')
          .eq('provider', 'paystack')
          .eq('metadata->>source', 'managed_plan')
          .eq('metadata->>provider_plan_id', planCode)
          .eq('metadata->>customer_email', normalizedEmail)
          .in('status', ['pending', 'paid'])
          .order('created_at', { ascending: false })
          .limit(2);
        if (error) throw error;
        // Never silently acknowledge an unlinked provider mandate.
        if (orders?.length !== 1) {
          if (orders && orders.length > 1) {
            for (const candidate of orders) {
              const { error: flagError } = await admin.from('billing_orders').update({
                metadata: { ...(candidate.metadata ?? {}), needs_manual_reconciliation: true, reconciliation_reason: 'Paystack subscription.create matched more than one managed-plan checkout.', reconciliation_marked_at: new Date().toISOString() },
              }).eq('id', candidate.id);
              if (flagError) throw flagError;
            }
            await markWebhookProcessed(admin, 'paystack', eventId);
            return NextResponse.json({ received: true, reconciliation: 'required' });
          }
          const { error: leaseError } = await admin.from('billing_webhook_events').update({ processing_started_at: null }).eq('provider', 'paystack').eq('event_id', eventId).eq('processed', false);
          if (leaseError) throw leaseError;
          return NextResponse.json({ error: 'Paystack subscription could not be matched to a HostSuite checkout. Reconciliation is required.' }, { status: 409 });
        }
        const order = orders[0];
        if (order) {
          const { data: linkedSubscription, error: subscriptionLookupError } = await admin.from('billing_subscriptions')
            .select('id')
            .eq('source_order_id', order.id)
            .maybeSingle();
          if (subscriptionLookupError) throw subscriptionLookupError;
          const { error: credentialError } = await admin.from('billing_subscription_provider_credentials').upsert({
            order_id: order.id,
            subscription_id: linkedSubscription?.id ?? null,
            provider: 'paystack',
            provider_subscription_id: providerCode,
            provider_subscription_token: typeof emailToken === 'string' ? emailToken : null,
            provider_plan_id: planCode,
            provider_customer_email: normalizedEmail,
            provider_next_billing_at: typeof subscriptionData.next_payment_date === 'string' ? subscriptionData.next_payment_date : null,
            updated_at: new Date().toISOString(),
          }, { onConflict: 'order_id' });
          if (credentialError) throw credentialError;
          if (linkedSubscription?.id) {
            const renewalUpdate: Record<string, unknown> = {
              renewal_setup_status: 'confirmed',
              auto_renew: true,
            };
            if (typeof subscriptionData.next_payment_date === 'string') {
              renewalUpdate.next_billing_at = subscriptionData.next_payment_date;
              renewalUpdate.current_period_end = subscriptionData.next_payment_date;
            }
            const { error: renewalStatusError } = await admin.from('billing_subscriptions')
              .update(renewalUpdate).eq('id', linkedSubscription.id);
            if (renewalStatusError) throw renewalStatusError;
          }
        }
      }
      await markWebhookProcessed(admin, 'paystack', eventId);
      return NextResponse.json({ received: true });
    }

    if (payload.event === 'charge.failed' && reference) {
      const { data: failedOrder, error: failedOrderError } = await admin.from('billing_orders')
        .select('id')
        .eq('provider', 'paystack')
        .eq('provider_reference', reference)
        .maybeSingle();
      if (failedOrderError) throw failedOrderError;
      if (failedOrder) {
        const { error: orderError } = await admin.from('billing_orders').update({ status: 'failed' }).eq('id', failedOrder.id).eq('status', 'pending');
        if (orderError) throw orderError;
        const { error: invoiceError } = await admin.from('billing_invoices').update({ status: 'void' }).eq('order_id', failedOrder.id).eq('status', 'open');
        if (invoiceError) throw invoiceError;
      }
      await markWebhookProcessed(admin, 'paystack', eventId);
      return NextResponse.json({ received: true });
    }

    if (payload.event === 'invoice.update') {
      const transactionReference = typeof data.transaction?.reference === 'string' ? data.transaction.reference : reference;
      const invoicePaid = data.paid === true || data.status === 'success' || data.transaction?.status === 'success';
      if (invoicePaid && (!transactionReference || !subscriptionCode)) {
        const { error: leaseError } = await admin.from('billing_webhook_events').update({ processing_started_at: null }).eq('provider', 'paystack').eq('event_id', eventId).eq('processed', false);
        if (leaseError) throw leaseError;
        return NextResponse.json({ error: 'Paid recurring invoice is missing its transaction or subscription reference. Reconciliation is required.' }, { status: 409 });
      }
      if (invoicePaid && transactionReference && subscriptionCode) {
        const invoiceVerifyResponse = await fetch(`https://api.paystack.co/transaction/verify/${encodeURIComponent(transactionReference)}`, {
          headers: { Authorization: `Bearer ${secret}` },
          cache: 'no-store',
        });
        const invoiceVerification = await invoiceVerifyResponse.json();
        const verifiedInvoiceTransaction = invoiceVerification?.data;
        if (!invoiceVerifyResponse.ok || !invoiceVerification?.status || verifiedInvoiceTransaction?.status !== 'success' || verifiedInvoiceTransaction?.reference !== transactionReference) {
          const { error: leaseError } = await admin.from('billing_webhook_events').update({ processing_started_at: null }).eq('provider', 'paystack').eq('event_id', eventId).eq('processed', false);
          if (leaseError) throw leaseError;
          return NextResponse.json({ error: 'Recurring invoice payment is not yet verified. Please retry.' }, { status: 409 });
        }
        const settled = await recordManagedPlanRenewal({
          provider: 'paystack',
          providerSubscriptionId: subscriptionCode,
          reference: transactionReference,
          amount: Number(verifiedInvoiceTransaction.amount) / 100,
          currency: verifiedInvoiceTransaction.currency,
          paidAt: typeof data.paid_at === 'string' ? data.paid_at : new Date().toISOString(),
          nextBillingAt: typeof subscriptionData.next_payment_date === 'string' ? subscriptionData.next_payment_date : null,
        });
        if (!settled) {
          const { error: leaseError } = await admin.from('billing_webhook_events').update({ processing_started_at: null }).eq('provider', 'paystack').eq('event_id', eventId).eq('processed', false);
          if (leaseError) throw leaseError;
          return NextResponse.json({ error: 'Recurring invoice could not be matched to a HostSuite subscription. Reconciliation is required.' }, { status: 409 });
        }
      }
      await markWebhookProcessed(admin, 'paystack', eventId);
      return NextResponse.json({ received: true });
    }

    if (payload.event === 'invoice.payment_failed') {
      await markManagedPlanRenewalFailed({ provider: 'paystack', providerSubscriptionId: subscriptionCode, reason: data.description ?? data.message ?? 'Paystack could not collect the recurring payment.' });
      await markWebhookProcessed(admin, 'paystack', eventId);
      return NextResponse.json({ received: true });
    }

    if (payload.event === 'subscription.not_renew' || payload.event === 'subscription.disable') {
      if (subscriptionCode) {
        const { data: credentials, error: credentialError } = await admin.from('billing_subscription_provider_credentials')
          .select('subscription_id')
          .eq('provider', 'paystack')
          .eq('provider_subscription_id', subscriptionCode)
          .maybeSingle();
        if (credentialError) throw credentialError;
        if (credentials?.subscription_id) {
          const { data: subscription, error: lookupError } = await admin.from('billing_subscriptions')
            .select('id,current_period_end')
            .eq('id', credentials.subscription_id)
            .maybeSingle();
          if (lookupError) throw lookupError;
          if (subscription) {
            const paidThrough = subscription.current_period_end && new Date(subscription.current_period_end) > new Date();
            const disabled = payload.event === 'subscription.disable';
            const { error } = await admin.from('billing_subscriptions').update({
              auto_renew: false,
              cancel_at_period_end: true,
              status: disabled && !paidThrough ? 'cancelled' : 'active',
              cancelled_at: new Date().toISOString(),
            }).eq('id', subscription.id);
            if (error) throw error;
          }
        }
      }
      await markWebhookProcessed(admin, 'paystack', eventId);
      return NextResponse.json({ received: true });
    }

    if (payload.event !== 'charge.success' || !reference) {
      await markWebhookProcessed(admin, 'paystack', eventId);
      return NextResponse.json({ received: true });
    }

    const verificationResponse = await fetch(`https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`, { headers: { Authorization: `Bearer ${secret}` }, cache: 'no-store' });
    const verification = await verificationResponse.json();
    const transaction = verification?.data;
    if (!verificationResponse.ok || !verification?.status || transaction?.status !== 'success' || transaction?.reference !== reference) return NextResponse.json({ error: 'Payment verification failed.' }, { status: 400 });

    const { data: order, error: orderLookupError } = await admin.from('billing_orders').select('id,user_id,total,currency,metadata,status,paid_at,provider').eq('provider', 'paystack').eq('provider_reference', reference).maybeSingle();
    if (orderLookupError) throw orderLookupError;
    if (order && Number(transaction.amount) !== Math.round(Number(order.total) * 100)) return NextResponse.json({ error: 'Payment amount mismatch.' }, { status: 400 });
    if (order && transaction.currency !== order.currency) return NextResponse.json({ error: 'Payment currency mismatch.' }, { status: 400 });

    const now = new Date().toISOString();
    if (order && !hasExactVerifiedOrderMetadata(transaction.metadata, order.id, order.user_id)) {
      const { error: reconciliationError } = await admin.from('billing_orders').update({
        metadata: { ...(order.metadata ?? {}), needs_manual_reconciliation: true, reconciliation_reason: 'Verified Paystack transaction is missing or has mismatched HostSuite order/customer metadata.', reconciliation_marked_at: now },
      }).eq('id', order.id);
      if (reconciliationError) throw reconciliationError;
      const { error: eventError } = await markWebhookProcessed(admin, 'paystack', eventId);
      if (eventError) throw eventError;
      return NextResponse.json({ received: true, reconciliation: 'required' });
    }

    if (order?.metadata?.source === 'ticket_quote') {
      const { data: settlement, error: settlementError } = await admin.rpc('settle_ticket_quote_payment', { p_order_id: order.id });
      if (settlementError) throw settlementError;
      if (settlement === 'stale_payment' || settlement === 'order_not_payable') {
        await markWebhookProcessed(admin, 'paystack', eventId);
        return NextResponse.json({ received: true, reconciliation: 'required' });
      }
      await markWebhookProcessed(admin, 'paystack', eventId);
      return NextResponse.json({ received: true, ticketQuote: settlement });
    }

    if (order) {
      const { data: settlementState, error: settlementError } = await admin.rpc('settle_verified_billing_order', {
        p_order_id: order.id,
        p_provider: 'paystack',
        p_provider_reference: reference,
        p_amount: Number(transaction.amount) / 100,
        p_currency: transaction.currency,
      });
      if (settlementError) throw settlementError;
      if (settlementState === 'reconciliation_required') {
        await admin.from('billing_orders').update({ metadata: { ...(order.metadata ?? {}), needs_manual_reconciliation: true, reconciliation_reason: 'Verified Paystack payment arrived for a non-payable order.', reconciliation_marked_at: now } }).eq('id', order.id);
        await markWebhookProcessed(admin, 'paystack', eventId);
        return NextResponse.json({ received: true, reconciliation: 'required' });
      }
      const providerDetails = {
        id: subscriptionCode,
        token: typeof subscriptionData.email_token === 'string' ? subscriptionData.email_token : null,
        customerEmail: typeof subscriptionData.customer?.email === 'string' ? subscriptionData.customer.email.toLowerCase() : (typeof order.metadata?.customer_email === 'string' ? order.metadata.customer_email : null),
        planId: typeof subscriptionData.plan?.plan_code === 'string' ? subscriptionData.plan.plan_code : order.metadata?.provider_plan_id,
        nextBillingAt: typeof subscriptionData.next_payment_date === 'string' ? subscriptionData.next_payment_date : null,
      };
      const managedPlan = await activateManagedPlanSubscription({ ...order, paid_at: now }, providerDetails);
      if (!managedPlan) {
        const { error: entitlementError } = await admin.rpc('grant_billing_order_value', { p_order_id: order.id });
        if (entitlementError) throw entitlementError;
        const { error: serviceInstanceError } = await admin.rpc('create_service_instances_for_order', { p_order_id: order.id });
        if (serviceInstanceError) throw serviceInstanceError;
        const { data: instances, error: instancesError } = await admin.from('service_instances').select('id').eq('order_id', order.id).eq('status', 'paid');
        if (instancesError) throw instancesError;
        for (const instance of instances ?? []) await provisionServiceInstance(instance.id);
      }
    } else if (subscriptionCode) {
      const settled = await recordManagedPlanRenewal({
        provider: 'paystack',
        providerSubscriptionId: subscriptionCode,
        reference,
        amount: Number(transaction.amount) / 100,
        currency: transaction.currency,
        paidAt: now,
        nextBillingAt: typeof subscriptionData.next_payment_date === 'string' ? subscriptionData.next_payment_date : null,
      });
      if (!settled) {
        const { error: leaseError } = await admin.from('billing_webhook_events').update({ processing_started_at: null }).eq('provider', 'paystack').eq('event_id', eventId).eq('processed', false);
        if (leaseError) throw leaseError;
        return NextResponse.json({ error: 'Recurring subscription could not be matched to a HostSuite account.' }, { status: 409 });
      }
    } else {
      // A verified charge without an order or an unambiguous recurring mandate is not a successful HostSuite fulfilment.
      // Keep the event unprocessed and release its lease so provider retries and operations can reconcile it.
      const { error: leaseError } = await admin.from('billing_webhook_events').update({ processing_started_at: null }).eq('provider', 'paystack').eq('event_id', eventId).eq('processed', false);
      if (leaseError) throw leaseError;
      return NextResponse.json({ error: 'Verified payment could not be matched to a HostSuite order or subscription. Reconciliation is required.' }, { status: 409 });
    }

    await markWebhookProcessed(admin, 'paystack', eventId);
    return NextResponse.json({ received: true });
  } catch (error) {
    console.error('Paystack webhook processing failed', error);
    return NextResponse.json({ error: 'Webhook processing failed.' }, { status: 500 });
  }
}

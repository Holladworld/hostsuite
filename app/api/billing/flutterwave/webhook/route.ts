import { NextResponse } from 'next/server';
import crypto from 'node:crypto';
import { createAdminSupabaseClient } from '@/lib/supabase-admin';
import { provisionServiceInstance } from '@/lib/services/provisioning';
import { hasExactVerifiedOrderMetadata } from '@/lib/billing/verified-payment-binding';
import { activateManagedPlanSubscription } from '@/lib/billing/managed-plan-settlement';
import { findFlutterwaveSubscriptionByTransaction, processFlutterwaveManagedPlanEvent } from '@/lib/billing/managed-plan-webhook-events';

type ProviderEventData = Record<string, unknown> & {
  transaction?: Record<string, unknown>;
  subscription?: Record<string, unknown>;
  plan?: Record<string, unknown>;
  customer?: Record<string, unknown>;
};

export const runtime = 'nodejs';

function safeEqual(left: string, right: string): boolean {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function validWebhookSignature(rawBody: string, request: Request, secretHash: string): boolean {
  const verifHash = request.headers.get('verif-hash');
  if (verifHash) return safeEqual(verifHash, secretHash);

  const signature = request.headers.get('flutterwave-signature');
  if (!signature) return false;
  const expected = crypto.createHmac('sha256', secretHash).update(rawBody).digest('base64');
  return safeEqual(signature, expected);
}

export async function POST(request: Request) {
  const secretHash = process.env.FLW_SECRET_HASH;
  if (!secretHash) return NextResponse.json({ error: 'Payment provider is not configured.' }, { status: 503 });
  const rawBody = await request.text();
  if (!validWebhookSignature(rawBody, request, secretHash)) return NextResponse.json({ error: 'Invalid webhook signature.' }, { status: 401 });
  const secret = process.env.FLW_SECRET_KEY;
  if (!secret) return NextResponse.json({ error: 'Payment provider is not configured.' }, { status: 503 });

  let eventId: string | null = null;
  let claimedOrderId: string | null = null;
  let fulfillmentClaimed = false;
  try {
    const payload = JSON.parse(rawBody) as { id?: string; type?: string; event?: string; data?: ProviderEventData };
    const reference = payload.data?.tx_ref;
    eventId = String(payload.id ?? payload.data?.id ?? reference ?? crypto.randomUUID());
    const admin = createAdminSupabaseClient();
    const { data: claimed, error: claimError } = await admin.rpc('claim_billing_webhook_event', { p_provider: 'flutterwave', p_event_id: eventId, p_event_type: payload.type ?? payload.event ?? 'unknown', p_payload: payload });
    if (claimError) throw claimError;
    if (claimed === 'processed') return NextResponse.json({ received: true, duplicate: true });
    if (claimed !== 'claimed') return NextResponse.json({ error: 'Webhook event is already being processed. Retry shortly.' }, { status: 503, headers: { 'Retry-After': '30' } });
    if (await processFlutterwaveManagedPlanEvent(payload)) {
      const { error: finishError } = await admin.rpc('finish_billing_webhook_event', { p_provider: 'flutterwave', p_event_id: eventId, p_success: true, p_error: null });
      if (finishError) throw finishError;
      return NextResponse.json({ received: true });
    }
    if (!reference || payload.data?.id == null) {
      const { error: finishError } = await admin.rpc('finish_billing_webhook_event', { p_provider: 'flutterwave', p_event_id: eventId, p_success: true, p_error: null });
      if (finishError) throw finishError;
      return NextResponse.json({ received: true });
    }

    const verify = await fetch(`https://api.flutterwave.com/v3/transactions/${encodeURIComponent(String(payload.data.id))}/verify`, { headers: { Authorization: `Bearer ${secret}` }, cache: 'no-store', signal: AbortSignal.timeout(15000) });
    const result = await verify.json();
    const transaction = result?.data;
    const { data: order } = await admin.from('billing_orders').select('id,user_id,total,currency,metadata,status,paid_at,provider').eq('provider', 'flutterwave').eq('provider_reference', reference).maybeSingle();
    if (!order) throw new Error('BILLING_ORDER_NOT_FOUND');

    if (!verify.ok || result?.status !== 'success' || transaction?.tx_ref !== reference) throw new Error('PAYMENT_VERIFICATION_PENDING_OR_FAILED');
    if (transaction?.status === 'failed') {
      const { error: failedOrderError } = await admin.from('billing_orders').update({ status: 'failed' }).eq('id', order.id);
      if (failedOrderError) throw failedOrderError;
      const { error: failedInvoiceError } = await admin.from('billing_invoices').update({ status: 'void' }).eq('order_id', order.id);
      if (failedInvoiceError) throw failedInvoiceError;
      const { error: finishError } = await admin.rpc('finish_billing_webhook_event', { p_provider: 'flutterwave', p_event_id: eventId, p_success: true, p_error: null });
      if (finishError) throw finishError;
      return NextResponse.json({ received: true, payment: 'failed' });
    }
    if (transaction?.status !== 'successful') {
      throw new Error('PAYMENT_VERIFICATION_PENDING_OR_FAILED');
    }
    if (Number(transaction?.amount) !== Number(order.total) || transaction?.currency !== order.currency) {
      const { error: reconciliationError } = await admin.from('billing_orders').update({ metadata: { ...(order.metadata ?? {}), needs_manual_reconciliation: true, reconciliation_reason: 'Verified Flutterwave transaction amount or currency does not match the HostSuite order.', reconciliation_marked_at: new Date().toISOString() } }).eq('id', order.id);
      if (reconciliationError) throw reconciliationError;
      const { error: finishError } = await admin.rpc('finish_billing_webhook_event', { p_provider: 'flutterwave', p_event_id: eventId, p_success: true, p_error: null });
      if (finishError) throw finishError;
      return NextResponse.json({ received: true, reconciliation: 'required' });
    }

    const now = new Date().toISOString();
    if (!hasExactVerifiedOrderMetadata(transaction.meta, order.id, order.user_id)) {
      const { error: reconciliationError } = await admin.from('billing_orders').update({
        metadata: { ...(order.metadata ?? {}), needs_manual_reconciliation: true, reconciliation_reason: 'Verified Flutterwave transaction is missing or has mismatched HostSuite order/customer metadata.', reconciliation_marked_at: now },
      }).eq('id', order.id);
      if (reconciliationError) throw reconciliationError;
      const { error: eventError } = await admin.rpc('finish_billing_webhook_event', { p_provider: 'flutterwave', p_event_id: eventId, p_success: true, p_error: null });
      if (eventError) throw eventError;
      return NextResponse.json({ received: true, reconciliation: 'required' });
    }

    if (order.metadata?.source === 'ticket_quote') {
      const { data: quoteSettlement, error: quoteSettlementError } = await admin.rpc('settle_ticket_quote_payment', { p_order_id: order.id });
      if (quoteSettlementError) throw quoteSettlementError;
      const { error: quoteFinishError } = await admin.rpc('finish_billing_webhook_event', { p_provider: 'flutterwave', p_event_id: eventId, p_success: true, p_error: null });
      if (quoteFinishError) throw quoteFinishError;
      return NextResponse.json({ received: true, ticketQuote: quoteSettlement, reconciliation: quoteSettlement === 'stale_payment' || quoteSettlement === 'order_not_payable' ? 'required' : undefined });
    }

    const { data: settlement, error: settlementError } = await admin.rpc('settle_verified_billing_order', {
      p_order_id: order.id,
      p_provider: 'flutterwave',
      p_provider_reference: reference,
      p_amount: Number(transaction.amount),
      p_currency: transaction.currency,
    });
    if (settlementError) throw settlementError;
    if (settlement === 'reconciliation_required') {
      const { error: reconciliationError } = await admin.from('billing_orders').update({
        metadata: { ...(order.metadata ?? {}), needs_manual_reconciliation: true, reconciliation_reason: 'Verified Flutterwave payment arrived for a non-payable order.', reconciliation_marked_at: now },
      }).eq('id', order.id);
      if (reconciliationError) throw reconciliationError;
      const { error: eventError } = await admin.rpc('finish_billing_webhook_event', { p_provider: 'flutterwave', p_event_id: eventId, p_success: true, p_error: null });
      if (eventError) throw eventError;
      return NextResponse.json({ received: true, reconciliation: 'required' });
    }
    const { error: paidSetupTicketError } = await admin.rpc('create_paid_setup_ticket', { p_order_id: order.id });
    if (paidSetupTicketError) throw paidSetupTicketError;

    if (order.metadata?.source === 'managed_plan') {
      const transactionId = payload.data?.id;
      const providerSubscriptionId = order.metadata?.auto_renew === true && (typeof transactionId === 'string' || typeof transactionId === 'number')
        ? await findFlutterwaveSubscriptionByTransaction(transactionId, secret)
        : null;
      if (order.metadata?.auto_renew === true && !providerSubscriptionId) {
        throw new Error('FLUTTERWAVE_SUBSCRIPTION_NOT_FOUND');
      }
      const managedPlan = await activateManagedPlanSubscription({ ...order, paid_at: now, provider: 'flutterwave' }, {
        id: providerSubscriptionId,
        customerEmail: typeof payload.data?.customer?.email === 'string' ? payload.data.customer.email.toLowerCase() : (typeof order.metadata?.customer_email === 'string' ? order.metadata.customer_email : null),
        planId: typeof order.metadata?.provider_plan_id === 'string' ? order.metadata.provider_plan_id : null,
        nextBillingAt: typeof payload.data?.next_due_date === 'string' ? payload.data.next_due_date : null,
      });
      if (!managedPlan) throw new Error('MANAGED_PLAN_ACTIVATION_FAILED');
      const { error: managedFinishError } = await admin.rpc('finish_billing_webhook_event', { p_provider: 'flutterwave', p_event_id: eventId, p_success: true, p_error: null });
      if (managedFinishError) throw managedFinishError;
      return NextResponse.json({ received: true, managedPlan: 'active' });
    }

    const { error: prepareError } = await admin.rpc('prepare_billing_order_fulfillment', { p_order_id: order.id });
    if (prepareError) throw prepareError;
    const { data: fulfillmentClaim, error: fulfillmentClaimError } = await admin.rpc('claim_billing_fulfillment_job', { p_order_id: order.id });
    if (fulfillmentClaimError) throw fulfillmentClaimError;
    if (!fulfillmentClaim) {
      const { data: job, error: jobError } = await admin.from('billing_fulfillment_jobs')
        .select('status,processing_until').eq('order_id', order.id).single();
      if (jobError) throw jobError;
      if (job.status === 'processing' && job.processing_until && new Date(job.processing_until).getTime() > Date.now()) {
        return NextResponse.json({ error: 'Order fulfilment is already running. Retry shortly.' }, { status: 503, headers: { 'Retry-After': '60' } });
      }
      if (job.status === 'completed') {
        const { error: finishError } = await admin.rpc('finish_billing_webhook_event', { p_provider: 'flutterwave', p_event_id: eventId, p_success: true, p_error: null });
        if (finishError) throw finishError;
        return NextResponse.json({ received: true, fulfilment: 'already_completed' });
      }
      throw new Error('FULFILLMENT_JOB_NOT_CLAIMED');
    }
    claimedOrderId = order.id;
    fulfillmentClaimed = true;

    if (fulfillmentClaim) {
      const { data: orderItems, error: orderItemsError } = await admin.from('billing_order_items')
        .select('product_id,provider')
        .eq('order_id', order.id);
      if (orderItemsError) throw orderItemsError;
      const orderProductIds = (orderItems ?? []).map((item) => item.product_id).filter(Boolean);
      const manualProductIds = new Set<string>(
        (orderItems ?? [])
          .filter((item) => item.provider === 'manual' && item.product_id)
          .map((item) => item.product_id as string),
      );
      if (orderProductIds.length) {
        const { data: manualProducts, error: manualProductsError } = await admin.from('billing_products')
          .select('id')
          .in('id', orderProductIds)
          .eq('metadata->>catalogue_group', 'individual')
          .eq('metadata->>fulfilment', 'manual');
        if (manualProductsError) throw manualProductsError;
        for (const product of manualProducts ?? []) manualProductIds.add(product.id);
      }
      const manualProductList = Array.from(manualProductIds);
      if (manualProductList.length) {
        const { error: manualServicesError } = await admin.from('service_instances')
          .update({ status: 'processing', provider_status: 'manual_fulfilment' })
          .eq('order_id', order.id)
          .in('product_id', manualProductList)
          .eq('status', 'paid');
        if (manualServicesError) throw manualServicesError;
      }
      const { data: instances, error: instancesError } = await admin
        .from('service_instances')
        .select('id,status,service_type,product_id')
        .eq('order_id', order.id);
      if (instancesError) throw instancesError;

      // Manual catalogue items have a paid setup ticket and are processed by the
      // Vobels team; only provider-provisioned services enter the adapter loop.
      const manualProductSet = manualProductIds;
      const priority = (serviceType: string) => serviceType === 'domain' ? 0 : serviceType === 'hosting' ? 1 : 2;
      const orderedInstances = [...(instances ?? [])]
        .filter((instance) => !manualProductSet.has(instance.product_id ?? ''))
        .sort((a, b) => priority(a.service_type) - priority(b.service_type));
      const fulfillmentFailures: string[] = [];
      for (const instance of orderedInstances) {
        if (instance.status === 'provisioning') {
          fulfillmentFailures.push(`${instance.id}:MANUAL_RECONCILIATION_REQUIRED`);
          continue;
        }
        if (instance.status !== 'paid' && instance.status !== 'provisioning_failed') continue;
        const outcome = await provisionServiceInstance(instance.id);
        if (!outcome.ok) fulfillmentFailures.push(`${instance.id}:${outcome.code}:${outcome.message}`);
      }
      if (fulfillmentFailures.length) {
        throw new Error(`FULFILLMENT_FAILED:${fulfillmentFailures.join(' | ')}`);
      }
      const { error: jobFinishError } = await admin.rpc('finish_billing_fulfillment_job', { p_order_id: order.id, p_success: true, p_error: null });
      if (jobFinishError) throw jobFinishError;
      fulfillmentClaimed = false;
    }

    const { error: eventError } = await admin.rpc('finish_billing_webhook_event', { p_provider: 'flutterwave', p_event_id: eventId, p_success: true, p_error: null });
    if (eventError) throw eventError;
    return NextResponse.json({ received: true });
  } catch (error) {
    if (fulfillmentClaimed && claimedOrderId) {
      const recoveryAdmin = createAdminSupabaseClient();
      const { error: jobReleaseError } = await recoveryAdmin.rpc('finish_billing_fulfillment_job', { p_order_id: claimedOrderId, p_success: false, p_error: error instanceof Error ? error.message : 'Unknown fulfilment error' });
      if (jobReleaseError) console.error('Unable to release Flutterwave fulfilment claim', jobReleaseError);
    }
    if (eventId) {
      const recoveryAdmin = createAdminSupabaseClient();
      const { error: releaseError } = await recoveryAdmin.rpc('finish_billing_webhook_event', { p_provider: 'flutterwave', p_event_id: eventId, p_success: false, p_error: error instanceof Error ? error.message : 'Unknown webhook error' });
      if (releaseError) console.error('Unable to release Flutterwave webhook claim', releaseError);
    }
    console.error('Flutterwave webhook processing failed', error);
    return NextResponse.json({ error: 'Webhook processing failed.' }, { status: 500 });
  }
}

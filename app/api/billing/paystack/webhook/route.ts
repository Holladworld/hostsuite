import { NextResponse } from 'next/server';
import crypto from 'node:crypto';
import { createAdminSupabaseClient } from '@/lib/supabase-admin';
import { provisionServiceInstance } from '@/lib/services/provisioning';
import { hasExactVerifiedOrderMetadata } from '@/lib/billing/verified-payment-binding';
import { activateManagedPlanSubscription } from '@/lib/billing/managed-plan-settlement';
import { processPaystackManagedPlanEvent } from '@/lib/billing/managed-plan-webhook-events';

type ProviderEventRecord = Record<string, unknown> & {
  id?: string | number;
  reference?: string;
  invoice_code?: string;
  subscription_code?: string;
  email_token?: string;
  next_payment_date?: string;
  email?: string;
  plan_code?: string;
  paid?: boolean;
  status?: string;
  paid_at?: string;
  description?: string;
  message?: string;
  tx_ref?: string;
  amount?: number | string;
  currency?: string;
  processor_response?: string;
  created_at?: string;
  customer?: ProviderEventRecord;
  subscription?: ProviderEventRecord;
  plan?: ProviderEventRecord;
  transaction?: ProviderEventRecord;
};

export const runtime = 'nodejs';

function validSignature(rawBody: string, signature: string | null, secret: string) {
  if (!signature) return false;
  const expected = crypto.createHmac('sha512', secret).update(rawBody).digest('hex');
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(signature, 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export async function POST(request: Request) {
  const secret = process.env.PAYSTACK_SECRET_KEY;
  if (!secret) return NextResponse.json({ error: 'Payment provider is not configured.' }, { status: 503 });
  const rawBody = await request.text();
  if (!validSignature(rawBody, request.headers.get('x-paystack-signature'), secret)) return NextResponse.json({ error: 'Invalid webhook signature.' }, { status: 401 });

  let eventId: string | null = null;
  let claimedOrderId: string | null = null;
  let fulfillmentClaimed = false;
  try {
    const payload = JSON.parse(rawBody) as { event?: string; data?: ProviderEventRecord };
    const data = payload.data ?? {};
    const reference = typeof data.reference === 'string' ? data.reference : (typeof data.transaction?.reference === 'string' ? data.transaction.reference : null);
    const subscriptionData = data.subscription ?? data;
    const subscriptionCode = typeof subscriptionData.subscription_code === 'string' ? subscriptionData.subscription_code : null;
    eventId = `${payload.event ?? 'unknown'}:${reference ?? data.invoice_code ?? subscriptionCode ?? String(data.id ?? crypto.randomUUID())}`;
    const admin = createAdminSupabaseClient();

    const { data: claimed, error: claimError } = await admin.rpc('claim_billing_webhook_event', { p_provider: 'paystack', p_event_id: eventId, p_event_type: payload.event ?? 'unknown', p_payload: payload });
    if (claimError) throw claimError;
    if (claimed === 'processed') return NextResponse.json({ received: true, duplicate: true });
    if (claimed !== 'claimed') return NextResponse.json({ error: 'Webhook event is already being processed. Retry shortly.' }, { status: 503, headers: { 'Retry-After': '30' } });
    if (await processPaystackManagedPlanEvent(payload)) {
      const { error: finishError } = await admin.rpc('finish_billing_webhook_event', { p_provider: 'paystack', p_event_id: eventId, p_success: true, p_error: null });
      if (finishError) throw finishError;
      return NextResponse.json({ received: true });
    }
    if (payload.event !== 'charge.success' || !reference) {
      const { error: finishError } = await admin.rpc('finish_billing_webhook_event', { p_provider: 'paystack', p_event_id: eventId, p_success: true, p_error: null });
      if (finishError) throw finishError;
      return NextResponse.json({ received: true });
    }

    const verificationResponse = await fetch(`https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`, { headers: { Authorization: `Bearer ${secret}` }, cache: 'no-store', signal: AbortSignal.timeout(15000) });
    const verification = await verificationResponse.json();
    const transaction = verification?.data;
    if (!verificationResponse.ok || !verification?.status || transaction?.status !== 'success') throw new Error('PAYMENT_VERIFICATION_PENDING_OR_FAILED');

    const { data: order } = await admin.from('billing_orders').select('id,user_id,total,currency,metadata,status,paid_at,provider').eq('provider', 'paystack').eq('provider_reference', reference).maybeSingle();
    if (!order) throw new Error('BILLING_ORDER_NOT_FOUND');
    if (Number(transaction.amount) !== Math.round(Number(order.total) * 100) || transaction.currency !== order.currency) {
      const { error: reconciliationError } = await admin.from('billing_orders').update({ metadata: { ...(order.metadata ?? {}), needs_manual_reconciliation: true, reconciliation_reason: 'Verified Paystack transaction amount or currency does not match the HostSuite order.', reconciliation_marked_at: new Date().toISOString() } }).eq('id', order.id);
      if (reconciliationError) throw reconciliationError;
      const { error: finishError } = await admin.rpc('finish_billing_webhook_event', { p_provider: 'paystack', p_event_id: eventId, p_success: true, p_error: null });
      if (finishError) throw finishError;
      return NextResponse.json({ received: true, reconciliation: 'required' });
    }

    const now = new Date().toISOString();
    if (!hasExactVerifiedOrderMetadata(transaction.metadata, order.id, order.user_id)) {
      const { error: reconciliationError } = await admin.from('billing_orders').update({
        metadata: { ...(order.metadata ?? {}), needs_manual_reconciliation: true, reconciliation_reason: 'Verified Paystack transaction is missing or has mismatched HostSuite order/customer metadata.', reconciliation_marked_at: now },
      }).eq('id', order.id);
      if (reconciliationError) throw reconciliationError;
      const { error: eventError } = await admin.rpc('finish_billing_webhook_event', { p_provider: 'paystack', p_event_id: eventId, p_success: true, p_error: null });
      if (eventError) throw eventError;
      return NextResponse.json({ received: true, reconciliation: 'required' });
    }

    if (order.metadata?.source === 'ticket_quote') {
      const { data: quoteSettlement, error: quoteSettlementError } = await admin.rpc('settle_ticket_quote_payment', { p_order_id: order.id });
      if (quoteSettlementError) throw quoteSettlementError;
      const { error: quoteFinishError } = await admin.rpc('finish_billing_webhook_event', { p_provider: 'paystack', p_event_id: eventId, p_success: true, p_error: null });
      if (quoteFinishError) throw quoteFinishError;
      return NextResponse.json({ received: true, ticketQuote: quoteSettlement, reconciliation: quoteSettlement === 'stale_payment' || quoteSettlement === 'order_not_payable' ? 'required' : undefined });
    }

    const { data: settlement, error: settlementError } = await admin.rpc('settle_verified_billing_order', {
      p_order_id: order.id,
      p_provider: 'paystack',
      p_provider_reference: reference,
      p_amount: Number(transaction.amount) / 100,
      p_currency: transaction.currency,
    });
    if (settlementError) throw settlementError;
    if (settlement === 'reconciliation_required') {
      const { error: reconciliationError } = await admin.from('billing_orders').update({
        metadata: { ...(order.metadata ?? {}), needs_manual_reconciliation: true, reconciliation_reason: 'Verified Paystack payment arrived for a non-payable order.', reconciliation_marked_at: now },
      }).eq('id', order.id);
      if (reconciliationError) throw reconciliationError;
      const { error: eventError } = await admin.rpc('finish_billing_webhook_event', { p_provider: 'paystack', p_event_id: eventId, p_success: true, p_error: null });
      if (eventError) throw eventError;
      return NextResponse.json({ received: true, reconciliation: 'required' });
    }

    const { error: paidSetupTicketError } = await admin.rpc('create_paid_setup_ticket', { p_order_id: order.id });
    if (paidSetupTicketError) throw paidSetupTicketError;

    if (order.metadata?.source === 'managed_plan') {
      const providerSubscription = data.subscription ?? data;
      const managedPlan = await activateManagedPlanSubscription({ ...order, paid_at: now, provider: 'paystack' }, {
        id: subscriptionCode,
        token: typeof providerSubscription.email_token === 'string' ? providerSubscription.email_token : null,
        customerEmail: typeof providerSubscription.customer?.email === 'string' ? providerSubscription.customer.email.toLowerCase() : (typeof order.metadata?.customer_email === 'string' ? order.metadata.customer_email : null),
        planId: typeof providerSubscription.plan?.plan_code === 'string' ? providerSubscription.plan.plan_code : (typeof order.metadata?.provider_plan_id === 'string' ? order.metadata.provider_plan_id : null),
        nextBillingAt: typeof providerSubscription.next_payment_date === 'string' ? providerSubscription.next_payment_date : null,
      });
      if (!managedPlan) throw new Error('MANAGED_PLAN_ACTIVATION_FAILED');
      const { error: managedFinishError } = await admin.rpc('finish_billing_webhook_event', { p_provider: 'paystack', p_event_id: eventId, p_success: true, p_error: null });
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
        const { error: finishError } = await admin.rpc('finish_billing_webhook_event', { p_provider: 'paystack', p_event_id: eventId, p_success: true, p_error: null });
        if (finishError) throw finishError;
        return NextResponse.json({ received: true, fulfilment: 'already_completed' });
      }
      throw new Error('FULFILLMENT_JOB_NOT_CLAIMED');
    }
    claimedOrderId = order.id;
    fulfillmentClaimed = true;

    // Payment is already secured above. A provider outage/configuration problem must
    // not make Paystack retry the payment event forever; each service records its own
    // provisioning failure and can be retried by the authenticated customer.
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

    const { error: eventError } = await admin.rpc('finish_billing_webhook_event', { p_provider: 'paystack', p_event_id: eventId, p_success: true, p_error: null });
    if (eventError) throw eventError;
    return NextResponse.json({ received: true });
  } catch (error) {
    if (fulfillmentClaimed && claimedOrderId) {
      const recoveryAdmin = createAdminSupabaseClient();
      const { error: jobReleaseError } = await recoveryAdmin.rpc('finish_billing_fulfillment_job', { p_order_id: claimedOrderId, p_success: false, p_error: error instanceof Error ? error.message : 'Unknown fulfilment error' });
      if (jobReleaseError) console.error('Unable to release Paystack fulfilment claim', jobReleaseError);
    }
    if (eventId) {
      const recoveryAdmin = createAdminSupabaseClient();
      const { error: releaseError } = await recoveryAdmin.rpc('finish_billing_webhook_event', { p_provider: 'paystack', p_event_id: eventId, p_success: false, p_error: error instanceof Error ? error.message : 'Unknown webhook error' });
      if (releaseError) console.error('Unable to release Paystack webhook claim', releaseError);
    }
    console.error('Paystack webhook processing failed', error);
    return NextResponse.json({ error: 'Webhook processing failed.' }, { status: 500 });
  }
}

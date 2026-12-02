import { NextResponse } from 'next/server';
import crypto from 'node:crypto';
import { createAdminSupabaseClient } from '@/lib/supabase-admin';
import { provisionServiceInstance } from '@/lib/services/provisioning';
import { hasExactVerifiedOrderMetadata } from '@/lib/billing/verified-payment-binding';

export const runtime = 'nodejs';

export async function POST(request: Request) {
  const secretHash = process.env.FLW_SECRET_HASH;
  if (!secretHash) return NextResponse.json({ error: 'Payment provider is not configured.' }, { status: 503 });
  const signature = request.headers.get('flutterwave-signature') ?? request.headers.get('verif-hash');
  if (!signature || signature !== secretHash) return NextResponse.json({ error: 'Invalid webhook signature.' }, { status: 401 });
  const secret = process.env.FLW_SECRET_KEY;
  if (!secret) return NextResponse.json({ error: 'Payment provider is not configured.' }, { status: 503 });

  let eventId: string | null = null;
  let claimedOrderId: string | null = null;
  let fulfillmentClaimed = false;
  try {
    const payload = await request.json() as { id?: string; type?: string; event?: string; data?: { id?: string | number; tx_ref?: string } };
    const reference = payload.data?.tx_ref;
    eventId = String(payload.id ?? payload.data?.id ?? reference ?? crypto.randomUUID());
    const admin = createAdminSupabaseClient();
    const { data: claimed, error: claimError } = await admin.rpc('claim_billing_webhook_event', { p_provider: 'flutterwave', p_event_id: eventId, p_event_type: payload.type ?? payload.event ?? 'unknown', p_payload: payload });
    if (claimError) throw claimError;
    if (claimed === 'processed') return NextResponse.json({ received: true, duplicate: true });
    if (claimed !== 'claimed') return NextResponse.json({ error: 'Webhook event is already being processed. Retry shortly.' }, { status: 503, headers: { 'Retry-After': '30' } });
    if (!reference || payload.data?.id == null) {
      const { error: finishError } = await admin.rpc('finish_billing_webhook_event', { p_provider: 'flutterwave', p_event_id: eventId, p_success: true, p_error: null });
      if (finishError) throw finishError;
      return NextResponse.json({ received: true });
    }

    const verify = await fetch(`https://api.flutterwave.com/v3/transactions/${encodeURIComponent(String(payload.data.id))}/verify`, { headers: { Authorization: `Bearer ${secret}` }, cache: 'no-store', signal: AbortSignal.timeout(15000) });
    const result = await verify.json();
    const transaction = result?.data;
    const { data: order } = await admin.from('billing_orders').select('id,user_id,total,currency,metadata,status').eq('provider', 'flutterwave').eq('provider_reference', reference).maybeSingle();
    if (!order) throw new Error('BILLING_ORDER_NOT_FOUND');

    const valid = verify.ok && result?.status === 'success' && transaction?.status === 'successful' && transaction?.tx_ref === reference;
    if (!valid) throw new Error('PAYMENT_VERIFICATION_PENDING_OR_FAILED');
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
      const { data: instances, error: instancesError } = await admin
        .from('service_instances')
        .select('id,status')
        .eq('order_id', order.id);
      if (instancesError) throw instancesError;
      for (const instance of instances ?? []) {
        if (instance.status === 'provisioning') {
          throw new Error('SERVICE_INSTANCE_REQUIRES_MANUAL_RECONCILIATION');
        }
        if (instance.status !== 'paid' && instance.status !== 'provisioning_failed') continue;
        const outcome = await provisionServiceInstance(instance.id);
        if (!outcome.ok) throw new Error(`FULFILLMENT_FAILED:${outcome.code}:${outcome.message}`);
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

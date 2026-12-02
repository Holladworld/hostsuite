import { NextResponse } from 'next/server';
import crypto from 'node:crypto';
import { createAdminSupabaseClient } from '@/lib/supabase-admin';
import { provisionServiceInstance } from '@/lib/services/provisioning';
import { hasExactVerifiedOrderMetadata } from '@/lib/billing/verified-payment-binding';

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

  try {
    const payload = JSON.parse(rawBody) as { event?: string; data?: { reference?: string } };
    const reference = payload.data?.reference;
    const eventId = `${payload.event ?? 'unknown'}:${reference ?? crypto.randomUUID()}`;
    const admin = createAdminSupabaseClient();

    const { data: existing } = await admin.from('billing_webhook_events').select('processed').eq('provider', 'paystack').eq('event_id', eventId).maybeSingle();
    if (existing?.processed) return NextResponse.json({ received: true });

    await admin.from('billing_webhook_events').upsert({ provider: 'paystack', event_id: eventId, event_type: payload.event ?? 'unknown', signature_valid: true, payload }, { onConflict: 'provider,event_id' });
    if (payload.event !== 'charge.success' || !reference) {
      await admin.from('billing_webhook_events').update({ processed: true, processed_at: new Date().toISOString() }).eq('provider', 'paystack').eq('event_id', eventId);
      return NextResponse.json({ received: true });
    }

    const verificationResponse = await fetch(`https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`, { headers: { Authorization: `Bearer ${secret}` }, cache: 'no-store' });
    const verification = await verificationResponse.json();
    const transaction = verification?.data;
    if (!verificationResponse.ok || !verification?.status || transaction?.status !== 'success') return NextResponse.json({ error: 'Payment verification failed.' }, { status: 400 });

    const { data: order } = await admin.from('billing_orders').select('id,user_id,total,currency,metadata,status').eq('provider', 'paystack').eq('provider_reference', reference).maybeSingle();
    if (!order) return NextResponse.json({ error: 'Order not found.' }, { status: 404 });
    if (Number(transaction.amount) !== Math.round(Number(order.total) * 100) || transaction.currency !== order.currency) return NextResponse.json({ error: 'Payment amount or currency mismatch.' }, { status: 400 });

    const now = new Date().toISOString();
    if (!hasExactVerifiedOrderMetadata(transaction.metadata, order.id, order.user_id)) {
      const { error: reconciliationError } = await admin.from('billing_orders').update({
        metadata: { ...(order.metadata ?? {}), needs_manual_reconciliation: true, reconciliation_reason: 'Verified Paystack transaction is missing or has mismatched HostSuite order/customer metadata.', reconciliation_marked_at: now },
      }).eq('id', order.id);
      if (reconciliationError) throw reconciliationError;
      const { error: eventError } = await admin.from('billing_webhook_events').update({ processed: true, processed_at: now }).eq('provider', 'paystack').eq('event_id', eventId);
      if (eventError) throw eventError;
      return NextResponse.json({ received: true, reconciliation: 'required' });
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
      const { error: eventError } = await admin.from('billing_webhook_events').update({ processed: true, processed_at: now }).eq('provider', 'paystack').eq('event_id', eventId);
      if (eventError) throw eventError;
      return NextResponse.json({ received: true, reconciliation: 'required' });
    }

    const { error: entitlementError } = await admin.rpc('grant_billing_order_value', { p_order_id: order.id });
    if (entitlementError) throw entitlementError;

    const { error: serviceInstanceError } = await admin.rpc('create_service_instances_for_order', { p_order_id: order.id });
    if (serviceInstanceError) throw serviceInstanceError;

    // Payment is already secured above. A provider outage/configuration problem must
    // not make Paystack retry the payment event forever; each service records its own
    // provisioning failure and can be retried by the authenticated customer.
    const { data: instances, error: instancesError } = await admin
      .from('service_instances')
      .select('id')
      .eq('order_id', order.id)
      .eq('status', 'paid');
    if (instancesError) throw instancesError;

    for (const instance of instances ?? []) {
      await provisionServiceInstance(instance.id);
    }

    const { error: eventError } = await admin.from('billing_webhook_events').update({ processed: true, processed_at: now }).eq('provider', 'paystack').eq('event_id', eventId);
    if (eventError) throw eventError;
    return NextResponse.json({ received: true });
  } catch (error) {
    console.error('Paystack webhook processing failed', error);
    return NextResponse.json({ error: 'Webhook processing failed.' }, { status: 500 });
  }
}

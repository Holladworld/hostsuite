import crypto from 'node:crypto';
import { createAdminSupabaseClient } from '@/lib/supabase-admin';

type ProviderName = 'paystack' | 'flutterwave';

function addPeriod(start: Date, interval: 'monthly' | 'quarterly' | 'yearly') {
  const next = new Date(start);
  const day = next.getUTCDate();
  next.setUTCDate(1);
  if (interval === 'monthly') next.setUTCMonth(next.getUTCMonth() + 1);
  else if (interval === 'quarterly') next.setUTCMonth(next.getUTCMonth() + 3);
  else next.setUTCFullYear(next.getUTCFullYear() + 1);
  const lastDay = new Date(Date.UTC(next.getUTCFullYear(), next.getUTCMonth() + 1, 0)).getUTCDate();
  next.setUTCDate(Math.min(day, lastDay));
  return next;
}

export async function recordManagedPlanRenewal(input: {
  provider: ProviderName;
  providerSubscriptionId: string;
  reference: string;
  amount: number;
  currency: string;
  paidAt?: string;
  nextBillingAt?: string | null;
}) {
  const admin = createAdminSupabaseClient();
  const { data: credentials, error: credentialsError } = await admin.from('billing_subscription_provider_credentials')
    .select('subscription_id')
    .eq('provider', input.provider)
    .eq('provider_subscription_id', input.providerSubscriptionId)
    .maybeSingle();
  if (credentialsError) throw credentialsError;
  if (!credentials?.subscription_id) return false;

  const { data: subscription, error: subscriptionError } = await admin.from('billing_subscriptions')
    .select('id,user_id,product_id,service_name,amount,currency,interval,status,auto_renew,renewal_consent_at,renewal_terms_version,current_period_end,metadata')
    .eq('id', credentials.subscription_id)
    .maybeSingle();
  if (subscriptionError) throw subscriptionError;
  if (!subscription) return false;
  if (Number(subscription.amount) !== Number(input.amount) || subscription.currency !== input.currency) {
    throw new Error('Recurring renewal amount or currency does not match the active subscription.');
  }
  const subscriptionMetadata = subscription.metadata && typeof subscription.metadata === 'object'
    ? subscription.metadata as Record<string, unknown>
    : {};
  const checkoutFeeAmount = Number(subscriptionMetadata.checkout_fee_amount ?? 0);
  const baseAmount = Number(subscriptionMetadata.base_amount ?? (Number(subscription.amount) - checkoutFeeAmount));
  const checkoutFeePct = Number(subscriptionMetadata.checkout_fee_pct ?? 0);
  if (!Number.isFinite(baseAmount) || baseAmount < 0 || !Number.isFinite(checkoutFeeAmount) || checkoutFeeAmount < 0
    || Math.round((baseAmount + checkoutFeeAmount) * 100) / 100 !== Math.round(Number(input.amount) * 100) / 100) {
    throw new Error('Recurring subscription fee breakdown does not match its authorized total.');
  }

  // A provider may report a delayed charge after cancellation or without a
  // complete consent record. Record the money for reconciliation, but never
  // extend service or treat it as an authorized renewal.
  const renewalAuthorized = subscription.auto_renew === true
    && typeof subscription.renewal_consent_at === 'string'
    && typeof subscription.renewal_terms_version === 'string'
    && subscription.renewal_terms_version.trim().length > 0;

  const paidAt = input.paidAt ?? new Date().toISOString();
  const paidAtDate = new Date(paidAt);
  const priorPeriodEnd = subscription.current_period_end ? new Date(subscription.current_period_end) : null;
  const periodStart = priorPeriodEnd && Number.isFinite(priorPeriodEnd.getTime()) && priorPeriodEnd > paidAtDate
    ? priorPeriodEnd
    : paidAtDate;
  const providerPeriodEnd = input.nextBillingAt ? new Date(input.nextBillingAt) : null;
  const periodEnd = providerPeriodEnd && Number.isFinite(providerPeriodEnd.getTime()) && providerPeriodEnd > periodStart
    ? providerPeriodEnd
    : addPeriod(periodStart, subscription.interval as 'monthly' | 'quarterly' | 'yearly');
  const subscriptionPeriod = {
    start: periodStart.toISOString(),
    end: periodEnd.toISOString(),
    next_renewal_at: periodEnd.toISOString(),
  };
  const idempotencyKey = `managed-renewal:${input.provider}:${input.reference}`;
  const { data: existingOrder, error: orderError } = await admin.from('billing_orders')
    .select('id')
    .eq('idempotency_key', idempotencyKey)
    .maybeSingle();
  if (orderError) throw orderError;
  let order = existingOrder;

  if (!order) {
    const inserted = await admin.from('billing_orders').insert({
      user_id: subscription.user_id,
      status: 'paid',
      currency: input.currency,
      subtotal: baseAmount,
      total: input.amount,
      payment_fee_total: checkoutFeeAmount,
      pricing_snapshot: { subtotal: baseAmount, checkout_fee: { rate_pct: checkoutFeePct, amount: checkoutFeeAmount }, total: input.amount, subscription_period: subscriptionPeriod },
      provider: input.provider,
      provider_reference: input.reference,
      idempotency_key: idempotencyKey,
      paid_at: paidAt,
      metadata: {
        source: 'managed_plan_renewal',
        subscription_id: subscription.id,
        provider_subscription_id: input.providerSubscriptionId,
        checkout_fee_amount: checkoutFeeAmount,
        checkout_fee_pct: checkoutFeePct,
        base_amount: baseAmount,
        subscription_period: subscriptionPeriod,
        ...(renewalAuthorized ? {} : { needs_manual_reconciliation: true, reconciliation_reason: 'A recurring charge arrived after automatic renewal was disabled or without a complete renewal-consent record.' }),
      },
    }).select('id').single();
    if (inserted.error) {
      if (inserted.error.code !== '23505') throw inserted.error;
      const retry = await admin.from('billing_orders').select('id').eq('idempotency_key', idempotencyKey).single();
      if (retry.error) throw retry.error;
      order = retry.data;
    } else order = inserted.data;
  }

  const orderId = order.id;
  const [{ data: existingItem, error: itemLookupError }, { data: existingInvoice, error: invoiceLookupError }] = await Promise.all([
    admin.from('billing_order_items').select('id').eq('order_id', orderId).maybeSingle(),
    admin.from('billing_invoices').select('id').eq('order_id', orderId).maybeSingle(),
  ]);
  if (itemLookupError) throw itemLookupError;
  if (invoiceLookupError) throw invoiceLookupError;

  if (!existingItem) {
    const { error } = await admin.from('billing_order_items').insert({
      order_id: orderId,
      product_id: subscription.product_id,
      product_name: subscription.service_name,
      quantity: 1,
      unit_price: baseAmount,
      total: baseAmount,
      metadata: { source: 'managed_plan_renewal', subscription_id: subscription.id, subscription_period: subscriptionPeriod },
    });
    if (error) throw error;
  }
  if (!existingInvoice) {
    const invoiceNumber = `HS-${new Date(paidAt).getUTCFullYear()}-${crypto.randomUUID().replaceAll('-', '').slice(0, 10).toUpperCase()}`;
    const { error } = await admin.from('billing_invoices').insert({
      user_id: subscription.user_id,
      order_id: orderId,
      invoice_number: invoiceNumber,
      status: 'paid',
      currency: input.currency,
      subtotal: baseAmount,
      total: input.amount,
      payment_fee_total: checkoutFeeAmount,
      pricing_snapshot: { subtotal: baseAmount, checkout_fee: { rate_pct: checkoutFeePct, amount: checkoutFeeAmount }, total: input.amount, subscription_period: subscriptionPeriod },
      paid_at: paidAt,
    });
    if (error) throw error;
  }

  if (!renewalAuthorized) return true;

  const { error: updateError } = await admin.from('billing_subscriptions').update({
    status: 'active',
    amount: input.amount,
    currency: input.currency,
    current_period_start: periodStart.toISOString(),
    current_period_end: periodEnd.toISOString(),
    next_billing_at: periodEnd.toISOString(),
    last_payment_at: paidAt,
    last_order_id: orderId,
    failed_payment_count: 0,
    last_payment_error: null,
  }).eq('id', subscription.id);
  if (updateError) throw updateError;
  return true;
}

export async function markManagedPlanRenewalFailed(input: {
  provider: ProviderName;
  providerSubscriptionId?: string | null;
  customerEmail?: string | null;
  amount?: number | null;
  reason?: string | null;
}) {
  const admin = createAdminSupabaseClient();
  let query = admin.from('billing_subscription_provider_credentials')
    .select('subscription_id,provider_subscription_id')
    .eq('provider', input.provider);
  if (input.providerSubscriptionId) query = query.eq('provider_subscription_id', input.providerSubscriptionId);
  else if (input.customerEmail) query = query.eq('provider_customer_email', input.customerEmail.toLowerCase());
  else return false;
  const { data: credentials, error } = await query.limit(20);
  if (error) throw error;
  if (!credentials?.length) return false;
  const subscriptionIds = credentials.map((item) => item.subscription_id).filter(Boolean);
  if (!subscriptionIds.length) return false;

  let subscriptionQuery = admin.from('billing_subscriptions')
    .select('id,amount,failed_payment_count,auto_renew')
    .in('id', subscriptionIds)
    .eq('auto_renew', true);
  if (typeof input.amount === 'number') subscriptionQuery = subscriptionQuery.eq('amount', input.amount);
  const { data: subscriptions, error: subscriptionError } = await subscriptionQuery.limit(2);
  if (subscriptionError) throw subscriptionError;
  if (!subscriptions || subscriptions.length !== 1) return false;

  const { error: updateError } = await admin.from('billing_subscriptions').update({
    status: 'past_due',
    failed_payment_count: Number(subscriptions[0].failed_payment_count ?? 0) + 1,
    last_payment_error: (input.reason ?? 'The payment provider reported a failed renewal.').slice(0, 500),
  }).eq('id', subscriptions[0].id);
  if (updateError) throw updateError;
  return true;
}

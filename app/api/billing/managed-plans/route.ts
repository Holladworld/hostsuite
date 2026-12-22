import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getVerifiedUser } from '@/lib/supabase-auth';
import { createAdminSupabaseClient } from '@/lib/supabase-admin';
import { createRecurringPaymentPlan, getPaymentProvider, isAmbiguousPaymentInitializationError } from '@/lib/payments/providers';
import { getManagedPlan, type ManagedPlanInterval, type ManagedPlanKey } from '@/lib/billing/managed-plans';
import { calculateCheckoutFee } from '@/lib/billing/checkout-fee';
import { claimPaymentInitialization, completePaymentInitialization, markPaymentInitializationUncertain, releasePaymentInitialization } from '@/lib/billing/payment-initialization';

const planSchema = z.object({
  planKey: z.enum(['starter_ops', 'managed_growth']),
  interval: z.enum(['monthly', 'quarterly', 'yearly']),
});

const checkoutSchema = planSchema.extend({
  autoRenew: z.boolean(),
  termsAccepted: z.literal(true),
  recurringConsent: z.boolean(),
  infrastructureChoice: z.literal('standard'),
  idempotencyKey: z.string().uuid(),
});

export async function GET(request: Request) {
  const parsed = planSchema.safeParse({
    planKey: new URL(request.url).searchParams.get('plan'),
    interval: new URL(request.url).searchParams.get('interval'),
  });
  if (!parsed.success) return NextResponse.json({ error: 'Choose a valid managed-care plan and billing period.' }, { status: 400 });
  try {
    const plan = await getManagedPlan(parsed.data.planKey as ManagedPlanKey, parsed.data.interval as ManagedPlanInterval);
    if (!plan) return NextResponse.json({ error: 'This plan is not available for online checkout yet.' }, { status: 404 });
    const provider = getPaymentProvider();
    const admin = createAdminSupabaseClient();
    const now = new Date().toISOString();
    const { data: feeRule, error: feeError } = await admin.from('billing_payment_fee_rules')
      .select('percentage_fee,fixed_fee,fee_cap,pass_to_customer')
      .eq('provider', provider.name).eq('currency', 'NGN').eq('active', true)
      .lte('starts_at', now).or(`ends_at.is.null,ends_at.gt.${now}`)
      .order('starts_at', { ascending: false }).limit(1).maybeSingle();
    if (feeError) throw feeError;
    const fee = feeRule?.pass_to_customer ? calculateCheckoutFee(plan.amount, { percentageFee:Number(feeRule.percentage_fee), fixedFee:Number(feeRule.fixed_fee), feeCap:feeRule.fee_cap===null?null:Number(feeRule.fee_cap) }) : 0;
    return NextResponse.json({
      id: plan.id,
      name: plan.name,
      tagline: typeof plan.metadata.tagline === 'string' ? plan.metadata.tagline : '',
      features: Array.isArray(plan.metadata.features) ? plan.metadata.features.filter((feature): feature is string => typeof feature === 'string') : [],
      interval: plan.interval,
      pricingStage: plan.pricingStage,
      amount: plan.amount,
      checkoutFeeAmount: fee,
      checkoutFeeRatePct: feeRule?.pass_to_customer ? Number(feeRule.percentage_fee) : 0,
      totalAmount: plan.amount + fee,
      currency: plan.currency,
      provider: provider.name,
    }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('Managed plan lookup failed', error);
    return NextResponse.json({ error: 'We could not load this plan right now.' }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const authenticated = await getVerifiedUser(request);
    const user = authenticated?.user;
    if (!user?.email) return NextResponse.json({ error: 'Please sign in before checkout.' }, { status: 401 });

    const parsed = checkoutSchema.safeParse(await request.json());
    if (!parsed.success) return NextResponse.json({ error: 'Confirm the plan terms and billing choice before continuing.' }, { status: 400 });
    if (parsed.data.autoRenew && !parsed.data.recurringConsent) {
      return NextResponse.json({ error: 'Please confirm authorization for recurring payments, or turn automatic renewal off.' }, { status: 400 });
    }

    const plan = await getManagedPlan(parsed.data.planKey as ManagedPlanKey, parsed.data.interval as ManagedPlanInterval);
    if (!plan) return NextResponse.json({ error: 'This plan is not available for online checkout yet.' }, { status: 404 });
    if (plan.pricingStage === 'launch' && parsed.data.autoRenew) return NextResponse.json({ error: 'Launch pricing is a one-time annual payment and cannot renew automatically.' }, { status: 400 });
    const provider = getPaymentProvider();
    if (!provider.isConfigured()) return NextResponse.json({ error: 'Online payment is temporarily unavailable. Please try again later.' }, { status: 503 });

    const admin = createAdminSupabaseClient();
    const now = new Date().toISOString();
    const { data: feeRule, error: feeError } = await admin.from('billing_payment_fee_rules')
      .select('percentage_fee,fixed_fee,fee_cap,pass_to_customer')
      .eq('provider', provider.name).eq('currency', 'NGN').eq('active', true)
      .lte('starts_at', now).or(`ends_at.is.null,ends_at.gt.${now}`)
      .order('starts_at', { ascending: false }).limit(1).maybeSingle();
    if (feeError) throw feeError;
    const checkoutFeeAmount = feeRule?.pass_to_customer ? calculateCheckoutFee(plan.amount, { percentageFee:Number(feeRule.percentage_fee), fixedFee:Number(feeRule.fixed_fee), feeCap:feeRule.fee_cap===null?null:Number(feeRule.fee_cap) }) : 0;
    const totalAmount = plan.amount + checkoutFeeAmount;
    const planVersion = `${plan.currency.toUpperCase().replace(/[^A-Z0-9]/g, '')}_${parsed.data.interval}_${Math.round(totalAmount * 100)}`;
    const metadataKey = `${provider.name}_plan_${planVersion}`;
    const existingPlanId = plan.metadata[metadataKey];
    const recurringPlanId = parsed.data.autoRenew && (typeof existingPlanId === 'string' || typeof existingPlanId === 'number')
      ? String(existingPlanId)
      : null;

    const reference = `HS-${provider.name.toUpperCase()}-${Date.now()}-${crypto.randomUUID().replaceAll('-', '').slice(0, 10)}`;
    const invoiceNumber = `HS-${new Date().getUTCFullYear()}-${crypto.randomUUID().replaceAll('-', '').slice(0, 10).toUpperCase()}`;
    const consentAt = parsed.data.autoRenew ? new Date().toISOString() : null;
    const metadata = {
      source: 'managed_plan',
      infrastructure_environment: parsed.data.infrastructureChoice,
      customer_confirmed_environment: true,
      infrastructure_declaration_at: new Date().toISOString(),
      plan_key: parsed.data.planKey,
      interval: parsed.data.interval,
      plan_name: plan.name,
      product_id: plan.id,
      auto_renew: parsed.data.autoRenew,
      service_terms_accepted_at: new Date().toISOString(),
      service_terms_version: 'hostsuite-managed-care-terms-2026-12',
      renewal_consent_at: consentAt,
      renewal_terms_version: 'managed-care-recurring-v1',
      provider: provider.name,
      provider_plan_id: recurringPlanId,
      customer_email: user.email.toLowerCase(),
      term_amount: plan.amount,
      checkout_fee_amount: checkoutFeeAmount,
      checkout_fee_pct: feeRule?.pass_to_customer ? Number(feeRule.percentage_fee) : 0,
      total_amount: totalAmount,
      currency: plan.currency,
    };

    const { data: createdOrder, error: orderError } = await admin.rpc('create_managed_plan_checkout_order', {
      p_user_id: user.id,
      p_product_id: plan.id,
      p_provider: provider.name,
      p_reference: reference,
      p_invoice_number: invoiceNumber,
      p_idempotency_key: parsed.data.idempotencyKey,
      p_metadata: metadata,
    }).single();
    if (orderError) {
      if (orderError.message.includes('MANAGED_PLAN_IDEMPOTENCY_CONFLICT') || orderError.message.includes('MANAGED_PLAN_CHECKOUT_FEE_MISMATCH')) {
        return NextResponse.json({ error: 'The plan total has changed. Please refresh and start checkout again.' }, { status: 409 });
      }
      throw orderError;
    }
    const checkoutOrder = createdOrder as { order_id: string; invoice_number: string } | null;
    if (!checkoutOrder?.order_id || !checkoutOrder.invoice_number) throw new Error('Managed-plan checkout order was not returned.');
    const orderId = checkoutOrder.order_id;
    const savedInvoiceNumber = checkoutOrder.invoice_number;
    const { data: order, error: orderLookupError } = await admin.from('billing_orders')
      .select('id,status,total,provider_reference,payment_authorization_url,metadata')
      .eq('id', orderId).eq('user_id', user.id).single();
    if (orderLookupError) throw orderLookupError;
    if (order.status !== 'pending') return NextResponse.json({ error: 'This checkout is no longer awaiting payment.' }, { status: 409 });
    if (order.metadata?.payment_initialization_uncertain === true) {
      return NextResponse.json({ error: 'We could not confirm the payment session. Please contact support before trying again.' }, { status: 409 });
    }
    const paymentClaim = await claimPaymentInitialization(admin, order.id);
    if (paymentClaim.status === 'ready') {
      return NextResponse.json({ authorizationUrl: paymentClaim.authorizationUrl, reference: order.provider_reference, orderId: order.id, invoiceNumber: savedInvoiceNumber });
    }
    if (paymentClaim.status === 'busy') {
      return NextResponse.json({ error: 'Your payment session is being prepared. Please retry in a moment; do not start another payment.' }, { status: 409 });
    }

    let orderMetadata = order.metadata && typeof order.metadata === 'object' && !Array.isArray(order.metadata)
      ? order.metadata as Record<string, unknown>
      : {};
    let effectiveRecurringPlanId = typeof orderMetadata.provider_plan_id === 'string' && orderMetadata.provider_plan_id
      ? orderMetadata.provider_plan_id
      : null;
    const callbackUrl = new URL('/checkout/success', process.env.NEXT_PUBLIC_SITE_URL || request.url).toString();
    let providerInitializationStarted = false;
    let providerAuthorizationReceived = false;
    try {
      if (parsed.data.autoRenew && !effectiveRecurringPlanId) {
        effectiveRecurringPlanId = await createRecurringPaymentPlan({
          provider: provider.name,
          name: plan.name,
          amount: totalAmount,
          currency: plan.currency,
          interval: parsed.data.interval,
        });
        const { data: savedPlanMetadata, error: planMetadataError } = await admin.from('billing_orders')
          .update({ metadata: { ...orderMetadata, provider_plan_id: effectiveRecurringPlanId } })
          .eq('id', order.id)
          .eq('status', 'pending')
          .eq('payment_initialized_at', paymentClaim.claimAt)
          .select('id')
          .maybeSingle();
        if (planMetadataError) throw planMetadataError;
        if (!savedPlanMetadata) throw new Error('RECURRING_PLAN_METADATA_PERSIST_FAILED');
        orderMetadata = { ...orderMetadata, provider_plan_id: effectiveRecurringPlanId };
        const { error: productMetadataError } = await admin.from('billing_products')
          .update({ metadata: { ...plan.metadata, [metadataKey]: effectiveRecurringPlanId } })
          .eq('id', plan.id);
        if (productMetadataError) console.error('Managed-plan provider plan cache update failed', productMetadataError);
      }
      providerInitializationStarted = true;
      const payment = await provider.initialize({
        email: user.email,
        amount: Number(order.total),
        currency: plan.currency,
        reference: order.provider_reference,
        callbackUrl,
        orderId: order.id,
        userId: user.id,
        recurringPlanId: effectiveRecurringPlanId ?? undefined,
      });
      providerAuthorizationReceived = true;
      const authorizationUrl = await completePaymentInitialization(admin, order.id, paymentClaim.claimAt, payment.authorizationUrl);
      return NextResponse.json({ authorizationUrl, reference: order.provider_reference, orderId: order.id, invoiceNumber: savedInvoiceNumber });
    } catch (providerError) {
      if (providerAuthorizationReceived || (providerInitializationStarted && isAmbiguousPaymentInitializationError(providerError))) {
        try {
          await markPaymentInitializationUncertain(admin, order.id, paymentClaim.claimAt, orderMetadata);
        } catch (reconciliationError) {
          console.error('Unable to hold ambiguous managed-plan payment for reconciliation', reconciliationError);
        }
        console.error('Managed-plan payment initialization outcome is uncertain; automatic retry is blocked', providerError);
        return NextResponse.json({ error: 'We could not confirm whether the payment session was created. Please contact support before trying again.' }, { status: 409 });
      }
      try {
        await releasePaymentInitialization(admin, order.id, paymentClaim.claimAt);
      } catch (releaseError) {
        console.error('Managed-plan payment initialization lease release failed', releaseError);
      }
      console.error('Managed-plan payment initialization failed', providerError);
      if (providerError instanceof Error && providerError.message === 'PAYMENT_PROVIDER_NOT_CONFIGURED') {
        return NextResponse.json({ error: 'Online payment is temporarily unavailable. Please try again later.' }, { status: 503 });
      }
      if (providerError instanceof Error && providerError.message === 'RECURRING_PLAN_CREATION_FAILED') {
        return NextResponse.json({ error: 'We could not prepare automatic renewal with the payment provider. No payment has been taken.' }, { status: 502 });
      }
      return NextResponse.json({ error: 'We could not start your payment. Your order is saved; retrying will reuse it.' }, { status: 502 });
    }
  } catch (error) {
    console.error('Managed plan checkout failed', error);
    return NextResponse.json({ error: 'We could not start checkout. Please try again.' }, { status: 500 });
  }
}

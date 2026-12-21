import { NextResponse } from 'next/server';
import { z } from 'zod';
import { createServerSupabaseClient } from '@/lib/supabase-server';
import { createAdminSupabaseClient } from '@/lib/supabase-admin';
import { domainMatchesProductExtension, getCheckoutProviderBlock, getProductProviderName, validateCheckoutItemConfiguration, verifyDomainAvailability, verifyHostingProductPlan } from '@/lib/billing/checkout-validation';
import { getWhoGoHostDomainPricing } from '@/lib/providers/whogohost';
import { calculateDomainRetailPrice, isLiveVerifiedDomainRegistrationPrice } from '@/lib/domains/pricing';

const bodySchema = z.object({
  productIds: z.array(z.string().uuid()).min(1).max(20).refine((ids) => new Set(ids).size === ids.length, 'Duplicate products are not allowed.'),
  quantities: z.record(z.string(), z.number().int().min(1).max(100)).optional(),
  metadata: z.record(z.string(), z.record(z.unknown())).optional(),
});

export async function POST(request: Request) {
  try {
    const supabase = await createServerSupabaseClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user?.email) return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });

    const parsed = bodySchema.safeParse(await request.json());
    if (!parsed.success) return NextResponse.json({ error: 'Invalid checkout request.' }, { status: 400 });
    const idempotencyKey = request.headers.get('idempotency-key')?.trim() ?? '';
    if (!z.string().uuid().safeParse(idempotencyKey).success) {
      return NextResponse.json({ error: 'A valid checkout idempotency key is required. Please retry from the checkout page.' }, { status: 400 });
    }

    const secret = process.env.PAYSTACK_SECRET_KEY;
    if (!secret) return NextResponse.json({ error: 'Payment provider is not configured yet.' }, { status: 503 });

    const admin = createAdminSupabaseClient();
    const { data: selectedProducts, error: selectedProductsError } = await admin.from('billing_products')
      .select('id,product_type,billing_mode,metadata')
      .in('id', parsed.data.productIds)
      .eq('active', true);
    if (selectedProductsError) throw selectedProductsError;
    if ((selectedProducts ?? []).length !== parsed.data.productIds.length) {
      return NextResponse.json({ error: 'One or more selected services are unavailable.' }, { status: 400 });
    }
    const productsById = new Map((selectedProducts ?? []).map((product) => [product.id, product]));
    const normalizedMetadata: Record<string, Record<string, unknown>> = {};
    for (const productId of parsed.data.productIds) {
      const product = productsById.get(productId);
      if (!product) return NextResponse.json({ error: 'One or more selected services are unavailable.' }, { status: 400 });
      if (product.product_type === 'managed_service') {
        return NextResponse.json({ error: 'Managed-care plans must use the dedicated terms and renewal-consent checkout.' }, { status: 400 });
      }
      if (!['domain', 'hosting', 'email', 'website'].includes(product.product_type)) {
        return NextResponse.json({ error: 'This product does not yet have a verified online fulfilment workflow.' }, { status: 409 });
      }
      if (product.billing_mode !== 'one_time') {
        return NextResponse.json({ error: 'This product requires a billing workflow that is not available in this checkout yet.' }, { status: 409 });
      }
      const quantity = parsed.data.quantities?.[productId] ?? 1;
      const configuration = validateCheckoutItemConfiguration(product.product_type, quantity, parsed.data.metadata?.[productId] ?? {});
      if (!configuration.ok) return NextResponse.json({ error: configuration.error }, { status: 400 });
      normalizedMetadata[productId] = configuration.metadata;

      if (!['domain', 'hosting', 'email', 'website'].includes(product.product_type)) continue;
      const providerName = getProductProviderName(product.product_type, product.metadata);
      const providerBlock = getCheckoutProviderBlock(product.product_type, providerName);
      if (providerBlock) return NextResponse.json({ error: providerBlock }, { status: 409 });
      if (product.product_type === 'hosting' && !(await verifyHostingProductPlan(providerName, product.metadata))) {
        return NextResponse.json({ error: 'The selected hosting package is not available on the connected provider.' }, { status: 409 });
      }
      if (product.product_type === 'domain') {
        const requestedDomain = typeof configuration.metadata.requestedDomain === 'string'
          ? configuration.metadata.requestedDomain
          : typeof configuration.metadata.domain === 'string' ? configuration.metadata.domain : '';
        if (!domainMatchesProductExtension(requestedDomain, product.metadata)) {
          return NextResponse.json({ error: 'The selected domain extension does not match the priced product. Return to domain search and choose the correct extension.' }, { status: 400 });
        }
        const availability = await verifyDomainAvailability(requestedDomain, providerName);
        if (!availability.ok) return NextResponse.json({ error: availability.error }, { status: 409 });

        // Paystack must enforce the same live supplier quote and saved markup as
        // the general billing route. Otherwise its order RPC would charge the
        // stale billing_products.price value.
        if (providerName === 'whogohost' || providerName === 'go54') {
          const supplierQuote = await getWhoGoHostDomainPricing(requestedDomain, 'register');
          if (!supplierQuote.ok) {
            return NextResponse.json({ error: 'The registrar could not confirm registration pricing for this extension. No payment has been started.' }, { status: 409 });
          }
          const expectedPriceRaw = request.headers.get('x-domain-quoted-price');
          const expectedPriceFromMetadata = parsed.data.metadata?.[productId]?.expectedDomainPrice;
          const expectedPrice = expectedPriceRaw !== null
            ? Number(expectedPriceRaw)
            : Number(expectedPriceFromMetadata);
          if (!Number.isFinite(expectedPrice) || expectedPrice <= 0) {
            return NextResponse.json({ error: 'Refresh the live domain quote and review the current price before payment.' }, { status: 409 });
          }
          const { data: registrationPrice, error: savedPriceError } = await admin.from('billing_domain_operation_prices')
            .select('markup_pct,supplier_cost,retail_price,quote_status,verified_at')
            .eq('product_id', productId).eq('operation', 'register').eq('term_years', 1).eq('active', true).maybeSingle();
          if (savedPriceError) throw savedPriceError;
          if (!isLiveVerifiedDomainRegistrationPrice(registrationPrice)) {
            return NextResponse.json({ error: 'Registration pricing for this extension has not been verified with the supplier. No payment has been started.' }, { status: 409 });
          }
          const markupPct = Number(registrationPrice.markup_pct);
          const currentRetailPrice = calculateDomainRetailPrice(supplierQuote.data.amount, markupPct);
          if (Math.abs(currentRetailPrice - expectedPrice) >= 0.01) {
            return NextResponse.json({
              error: 'The registrar price changed after the quote was shown. Return to domain search and review the updated price before payment.',
              updatedPrice: currentRetailPrice,
            }, { status: 409 });
          }
          const { error: refreshPriceError } = await admin.rpc('admin_upsert_domain_operation_price', {
            p_product_id: productId,
            p_operation: 'register',
            p_term_years: 1,
            p_supplier_cost: supplierQuote.data.amount,
            p_markup_pct: markupPct,
            p_retail_price: currentRetailPrice,
            p_quote_status: 'live_verified',
            p_verified_at: new Date().toISOString(),
          });
          if (refreshPriceError) throw refreshPriceError;
        }
      }
    }
    const items = parsed.data.productIds.map((productId) => ({
      product_id: productId,
      quantity: parsed.data.quantities?.[productId] ?? 1,
      metadata: normalizedMetadata[productId],
    }));
    const reference = `HS-${crypto.randomUUID().replaceAll('-', '').slice(0, 24)}`;
    const invoiceNumber = `HS-${new Date().getUTCFullYear()}-${crypto.randomUUID().replaceAll('-', '').slice(0, 10).toUpperCase()}`;

    const { data: created, error: createError } = await admin.rpc('create_billing_checkout_order', {
      p_user_id: user.id,
      p_provider: 'paystack',
      p_idempotency_key: idempotencyKey,
      p_provider_reference: reference,
      p_invoice_number: invoiceNumber,
      p_items: items,
    });
    if (createError) {
      if (createError.message.includes('PRODUCT_NOT_FOUND')) return NextResponse.json({ error: 'One or more selected services are unavailable.' }, { status: 400 });
      if (createError.message.includes('IDEMPOTENCY_KEY_CONFLICT')) return NextResponse.json({ error: 'This checkout key was already used for a different order. Start a new checkout.' }, { status: 409 });
      if (createError.message.includes('INVALID_') || createError.message.includes('UNSUPPORTED_CURRENCY')) return NextResponse.json({ error: 'The selected service configuration is invalid.' }, { status: 400 });
      throw createError;
    }

    const orderId = Array.isArray(created) ? created[0]?.order_id : (created as { order_id?: string } | null)?.order_id;
    if (!orderId) throw new Error('CHECKOUT_ORDER_NOT_CREATED');
    const [{ data: order, error: orderError }, { data: invoice, error: invoiceError }] = await Promise.all([
      admin.from('billing_orders').select('id,total,currency,provider_reference,status,payment_authorization_url').eq('id', orderId).eq('user_id', user.id).single(),
      admin.from('billing_invoices').select('invoice_number').eq('order_id', orderId).single(),
    ]);
    if (orderError) throw orderError;
    if (invoiceError) throw invoiceError;
    if (order.status !== 'pending') return NextResponse.json({ error: 'This order is no longer awaiting payment. Refresh your billing page.' }, { status: 409 });
    if (order.payment_authorization_url) return NextResponse.json({ authorizationUrl: order.payment_authorization_url, reference: order.provider_reference, orderId: order.id, invoiceNumber: invoice.invoice_number });

    const callbackUrl = new URL('/portal/billing', process.env.NEXT_PUBLIC_SITE_URL || request.url).toString();
    const response = await fetch('https://api.paystack.co/transaction/initialize', {
      method: 'POST',
      headers: { Authorization: `Bearer ${secret}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: user.email,
        amount: Math.round(Number(order.total) * 100),
        currency: order.currency,
        reference: order.provider_reference,
        callback_url: callbackUrl,
        metadata: { order_id: order.id, user_id: user.id },
      }),
      cache: 'no-store',
      signal: AbortSignal.timeout(15000),
    });
    const result = await response.json();
    if (!response.ok || !result.status || !result.data?.authorization_url) {
      return NextResponse.json({ error: 'Unable to initialize payment. Your order is saved; retrying this checkout will reuse it.' }, { status: 502 });
    }
    const { error: persistError } = await admin.from('billing_orders').update({ payment_authorization_url: result.data.authorization_url, payment_initialized_at: new Date().toISOString() }).eq('id', order.id).eq('status', 'pending');
    if (persistError) throw persistError;
    return NextResponse.json({ authorizationUrl: result.data.authorization_url, reference: order.provider_reference, orderId: order.id, invoiceNumber: invoice.invoice_number });
  } catch (error) {
    console.error('Paystack initialization failed', error);
    return NextResponse.json({ error: 'Unable to start payment.' }, { status: 500 });
  }
}

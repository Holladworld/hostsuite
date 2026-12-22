import { NextResponse } from 'next/server';
import { z } from 'zod';
import { createServerSupabaseClient } from '@/lib/supabase-server';
import { createAdminSupabaseClient } from '@/lib/supabase-admin';
import { getPaymentProvider, isAmbiguousPaymentInitializationError } from '@/lib/payments/providers';
import { domainMatchesProductExtension, getCheckoutProviderBlock, getProductProviderName, validateCheckoutItemConfiguration, verifyDomainAvailability, verifyHostingProductPlan } from '@/lib/billing/checkout-validation';
import { getWhoGoHostTldPricingForExtension } from '@/lib/providers/whogohost';
import { calculateDomainRetailPrice, isLiveVerifiedDomainRegistrationPrice } from '@/lib/domains/pricing';
import { customerMessages } from '@/lib/customer-messages';
import { validatePublicMonitorUrl, verifyUptimeRobotConnection } from '@/lib/providers/uptimerobot';
import { claimPaymentInitialization, completePaymentInitialization, markPaymentInitializationUncertain, releasePaymentInitialization } from '@/lib/billing/payment-initialization';

const bodySchema = z.object({
  productIds: z.array(z.string().uuid()).min(1).max(20).refine((ids) => new Set(ids).size === ids.length),
  paymentProvider: z.enum(['paystack', 'flutterwave']).optional(),
  quantities: z.record(z.string(), z.number().int().min(1).max(100)).optional(),
  metadata: z.record(z.string(), z.record(z.string(), z.unknown())).optional(),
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
      return NextResponse.json({ error: 'A valid checkout idempotency key is required.' }, { status: 400 });
    }

    const provider = getPaymentProvider(parsed.data.paymentProvider);
    if (!provider.isConfigured()) return NextResponse.json({ error: customerMessages.paymentUnavailable }, { status: 503 });
    const admin = createAdminSupabaseClient();
    const { data: selectedProducts, error: selectedProductsError } = await admin.from('billing_products')
      .select('id,slug,product_type,billing_mode,metadata')
      .in('id', parsed.data.productIds)
      .eq('active', true);
    if (selectedProductsError) throw selectedProductsError;
    if ((selectedProducts ?? []).length !== parsed.data.productIds.length) {
      return NextResponse.json({ error: 'One or more selected services are unavailable.' }, { status: 400 });
    }

    const { data: activeSubscriptions, error: activeSubscriptionsError } = await admin.from('billing_subscriptions')
      .select('product_id')
      .eq('user_id', user.id)
      .eq('status', 'active')
      .gt('current_period_end', new Date().toISOString());
    if (activeSubscriptionsError) throw activeSubscriptionsError;
    const activeSubscriptionProductIds = (activeSubscriptions ?? []).map((subscription) => subscription.product_id).filter(Boolean);
    let activeIncludedKinds = new Set<string>();
    if (activeSubscriptionProductIds.length) {
      const { data: activePlanProducts, error: activePlanProductsError } = await admin.from('billing_products')
        .select('metadata')
        .in('id', activeSubscriptionProductIds);
      if (activePlanProductsError) throw activePlanProductsError;
      activeIncludedKinds = new Set((activePlanProducts ?? []).flatMap((product) =>
        Array.isArray(product.metadata?.included_service_kinds)
          ? product.metadata.included_service_kinds.filter((kind: unknown): kind is string => typeof kind === 'string')
          : [],
      ));
    }
    for (const product of selectedProducts ?? []) {
      if (product.metadata?.catalogue_group !== 'individual') continue;
      const serviceKind = String(product.metadata?.service_kind ?? '');
      const setupKind = String(product.metadata?.setupKind ?? '');
      if (activeIncludedKinds.has(serviceKind) || activeIncludedKinds.has(setupKind)) {
        return NextResponse.json({ error: 'This service is already included in your active HostSuite plan. Contact support if you need work beyond the included allowance.' }, { status: 409 });
      }
    }

    const productsById = new Map((selectedProducts ?? []).map((product) => [product.id, product]));
    const normalizedMetadata: Record<string, Record<string, unknown>> = {};
    const manualHostingProductIds = new Set<string>();
    for (const productId of parsed.data.productIds) {
      const product = productsById.get(productId);
      if (!product) return NextResponse.json({ error: 'One or more selected services are unavailable.' }, { status: 400 });
      if (product.product_type === 'managed_service' && (product.billing_mode !== 'one_time' || !['email_setup','wordpress_install','wordpress_config'].includes(String(product.metadata?.setupKind)))) {
        return NextResponse.json({ error: 'This plan needs its dedicated checkout process.' }, { status: 400 });
      }
      if (!['domain', 'hosting', 'email', 'website', 'managed_service', 'other'].includes(product.product_type)) {
        return NextResponse.json({ error: 'This service is not available for online purchase yet.' }, { status: 409 });
      }
      if (product.metadata?.service_kind === 'availability_monitoring' && !(await verifyUptimeRobotConnection())) {
        return NextResponse.json({ error: 'Website monitoring checkout is temporarily unavailable because the UptimeRobot connection has not passed verification.' }, { status: 409 });
      }
      if (product.billing_mode !== 'one_time') {
        return NextResponse.json({ error: 'This service is not available for online purchase yet.' }, { status: 409 });
      }

      const quantity = parsed.data.quantities?.[productId] ?? 1;
      const rawConfiguration = parsed.data.metadata?.[productId] ?? {};
      const validationType = product.product_type === 'other' && product.metadata?.catalogue_group === 'individual'
        ? 'individual_service'
        : product.product_type;
      const validationConfiguration = product.product_type === 'managed_service'
        ? { ...rawConfiguration, setupKind: product.metadata?.setupKind }
        : rawConfiguration;
      const configuration = validateCheckoutItemConfiguration(validationType, quantity, validationConfiguration);
      if (!configuration.ok) {
        // Internal diagnostics deliberately exclude submitted metadata and all customer contact values.
        console.error('Checkout item configuration rejected', {
          stage: 'item_configuration',
          productId: product.id,
          productSlug: product.slug,
          productType: product.product_type,
          rule: configuration.diagnostic.rule,
          issueCodes: configuration.diagnostic.issueCodes ?? [],
          issuePaths: configuration.diagnostic.issuePaths ?? [],
        });
        return NextResponse.json({ error: 'Please check the details you entered and try again.' }, { status: 400 });
      }
      let normalizedItemMetadata = configuration.metadata;
      if (product.metadata?.service_kind === 'availability_monitoring') {
        if (typeof configuration.metadata.websiteUrl !== 'string') {
          return NextResponse.json({ error: 'Enter the public website URL you want monitored.' }, { status: 400 });
        }
        try {
          normalizedItemMetadata = {
            ...configuration.metadata,
            websiteUrl: validatePublicMonitorUrl(configuration.metadata.websiteUrl),
          };
        } catch {
          return NextResponse.json({ error: 'Enter a public website URL using HTTP or HTTPS.' }, { status: 400 });
        }
      }
      normalizedMetadata[productId] = normalizedItemMetadata;
      if (product.product_type === 'managed_service') {
        const setupKind = String(product.metadata?.setupKind ?? '');
        if (configuration.metadata.setupKind && configuration.metadata.setupKind !== setupKind) return NextResponse.json({ error: 'The selected setup option is not valid.' }, { status: 400 });
        const accountLimit = Number(product.metadata?.accountLimit ?? 0);
        const addresses = Array.isArray(configuration.metadata.emailAddresses) ? configuration.metadata.emailAddresses : [];
        if (setupKind === 'email_setup' && (!accountLimit || addresses.length < 1 || addresses.length > accountLimit)) {
          return NextResponse.json({ error: 'Choose an email setup option that matches the number of addresses.' }, { status: 400 });
        }
      }

      if (['domain', 'hosting', 'email', 'website'].includes(product.product_type)) {
        const providerName = getProductProviderName(product.product_type, product.metadata);
        if (product.product_type === 'hosting') {
          // Self-service hosting must pass a live WHM package/resource check.
          // Only the explicitly selected Vobels-managed path may enter manual
          // fulfilment while the external provider is being sourced.
          const managedByVobels = normalizedMetadata[productId]?.managementMode === 'hostsuite';
          const providerReady = managedByVobels ? false : await verifyHostingProductPlan(providerName, product.metadata);
          if (!managedByVobels && !providerReady) {
            return NextResponse.json({ error: 'This hosting plan is temporarily unavailable for self-service checkout because its Truehost package or WHM connection could not be verified.' }, { status: 409 });
          }
          if (managedByVobels) manualHostingProductIds.add(productId);
        } else {
          const providerBlock = getCheckoutProviderBlock(product.product_type, providerName);
          if (providerBlock) return NextResponse.json({ error: customerMessages.checkoutUnavailable }, { status: 409 });
        }
        if (product.product_type === 'domain') {
          const requestedDomain = typeof configuration.metadata.requestedDomain === 'string'
            ? configuration.metadata.requestedDomain
            : typeof configuration.metadata.domain === 'string' ? configuration.metadata.domain : '';
          if (!domainMatchesProductExtension(requestedDomain, product.metadata)) {
            return NextResponse.json({ error: 'The selected domain extension does not match the priced product. Return to domain search and choose the correct extension.' }, { status: 400 });
          }
          const availability = await verifyDomainAvailability(requestedDomain);
          if (!availability.ok) return NextResponse.json({ error: 'We could not confirm this domain is available. Please return to domain search and try again.' }, { status: 409 });
          if (providerName === 'go54') {
            // GO54 does not yet have its own verified pricing adapter. Never
            // validate a GO54 order against WhoGoHost's unrelated price list.
            return NextResponse.json({ error: customerMessages.domainPriceUnavailable }, { status: 409 });
          }
          if (providerName === 'whogohost') {
            // Use the reseller's supported bulk TLD price list for the final
            // payment-time recheck. The per-domain pricing endpoint is not
            // enabled for this reseller account and must not block checkout.
            const requestedTld = String(product.metadata?.tld ?? '').trim().toLowerCase();
            const supplierQuote = await getWhoGoHostTldPricingForExtension(requestedTld);
            if (!supplierQuote.ok) {
              console.error('Domain registration price recheck failed:', { domain: requestedDomain, result: supplierQuote });
              return NextResponse.json({ error: customerMessages.domainPriceUnavailable }, { status: 409 });
            }
            const supplierTld = supplierQuote.data;
            const supplierPrices = supplierTld?.prices;
            if (!supplierPrices || !(['register', 'renew', 'transfer'] as const).every((operation) =>
              typeof supplierPrices[operation] === 'number' && Number.isFinite(supplierPrices[operation]) && supplierPrices[operation]! > 0
            )) {
              console.error('Complete domain operation pricing is missing from supplier catalogue:', { domain: requestedDomain, tld: requestedTld });
              return NextResponse.json({ error: customerMessages.domainPriceUnavailable }, { status: 409 });
            }
            const supplierRegistrationCost = supplierPrices.register!;
            const expectedPriceRaw = request.headers.get('x-domain-quoted-price');
            const expectedPriceFromMetadata = parsed.data.metadata?.[productId]?.expectedDomainPrice;
            const expectedPrice = expectedPriceRaw !== null
              ? Number(expectedPriceRaw)
              : Number(expectedPriceFromMetadata);
            if (!Number.isFinite(expectedPrice) || expectedPrice <= 0) {
              return NextResponse.json({ error: 'Refresh the live domain quote and review the current price before payment.' }, { status: 409 });
            }
            const { data: savedOperationPrices, error: savedPriceError } = await admin.from('billing_domain_operation_prices')
              .select('operation,markup_pct,supplier_cost,retail_price,quote_status,verified_at')
              .eq('product_id', productId).eq('term_years',1).eq('active',true);
            if (savedPriceError) throw savedPriceError;
            const savedByOperation = new Map((savedOperationPrices ?? []).map((row) => [row.operation, row]));
            const allOperationsVerified = (['register', 'renew', 'transfer'] as const)
              .every((operation) => isLiveVerifiedDomainRegistrationPrice(savedByOperation.get(operation)));
            const registrationPrice = savedByOperation.get('register');
            if (!allOperationsVerified || !registrationPrice) {
              return NextResponse.json({ error: customerMessages.domainPriceUnavailable }, { status: 409 });
            }
            const markupPct = Number(registrationPrice.markup_pct);
            const currentRetailPrice = calculateDomainRetailPrice(supplierRegistrationCost, markupPct);
            if (Math.abs(currentRetailPrice - expectedPrice) >= 0.01) {
              return NextResponse.json({
                error: customerMessages.domainPriceChanged,
                updatedPrice: currentRetailPrice,
              }, { status: 409 });
            }
            normalizedMetadata[productId] = {
              ...normalizedMetadata[productId],
              domainPriceSnapshot: {
                operation: 'register',
                termYears: 1,
                supplierCost: supplierRegistrationCost,
                markupPct,
                retailPrice: currentRetailPrice,
                quoteStatus: 'live_verified',
                currency: 'NGN',
              },
            };
          }
        }
      }
    }

    const registeredDomain = parsed.data.productIds.map((id) => normalizedMetadata[id]).find((metadata) => metadata?.serviceType === 'domain');
    if (registeredDomain) {
      const domain = String(registeredDomain.requestedDomain ?? registeredDomain.domain ?? '').toLowerCase();
      for (const productId of parsed.data.productIds) {
        const product = productsById.get(productId);
        const metadata = normalizedMetadata[productId];
        if (product?.product_type === 'hosting' || product?.product_type === 'managed_service') {
          if (String(metadata?.domain ?? '').toLowerCase() !== domain) return NextResponse.json({ error: 'All selected services must use the domain in this order.' }, { status: 400 });
        }
      }
    }

    const items = parsed.data.productIds.map((productId) => ({
      product_id: productId,
      quantity: parsed.data.quantities?.[productId] ?? 1,
      metadata: normalizedMetadata[productId],
    }));
    const reference = `HS-${provider.name.toUpperCase()}-${crypto.randomUUID().replaceAll('-', '').slice(0, 20)}`;
    const invoiceNumber = `HS-${new Date().getUTCFullYear()}-${crypto.randomUUID().replaceAll('-', '').slice(0, 10).toUpperCase()}`;
    const { data: created, error: createError } = await admin.rpc('create_billing_checkout_order', {
      p_user_id: user.id,
      p_provider: provider.name,
      p_idempotency_key: idempotencyKey,
      p_provider_reference: reference,
      p_invoice_number: invoiceNumber,
      p_items: items,
    });
    if (createError) {
      if (createError.message.includes('PRODUCT_NOT_FOUND')) return NextResponse.json({ error: 'One or more selected services are unavailable.' }, { status: 400 });
      if (createError.message.includes('IDEMPOTENCY_KEY_CONFLICT')) return NextResponse.json({ error: 'We could not continue this checkout. Please refresh the page and try again.' }, { status: 409 });
      if (createError.message.includes('CHECKOUT_TOTAL_CHANGED_RESTART')) return NextResponse.json({ error: 'The checkout total has changed. Please refresh and start checkout again.' }, { status: 409 });
      if (createError.message.includes('INVALID_') || createError.message.includes('UNSUPPORTED_CURRENCY')) return NextResponse.json({ error: 'The selected service configuration is invalid.' }, { status: 400 });
      throw createError;
    }

    const orderId = Array.isArray(created) ? created[0]?.order_id : (created as { order_id?: string } | null)?.order_id;
    if (!orderId) throw new Error('CHECKOUT_ORDER_NOT_CREATED');

    // Pin manual fulfilment on the order item before payment so the webhook
    // never attempts reseller provisioning when it was not verified at checkout.
    const manualHostingIds = Array.from(manualHostingProductIds);
    if (manualHostingIds.length) {
      const { error: routingError } = await admin.from('billing_order_items')
        .update({ provider: 'manual' })
        .eq('order_id', orderId)
        .in('product_id', manualHostingIds);
      if (routingError) throw routingError;
    }

    const [{ data: order, error: orderError }, { data: invoice, error: invoiceError }] = await Promise.all([
      admin.from('billing_orders').select('id,total,currency,provider_reference,status,payment_authorization_url,metadata').eq('id', orderId).eq('user_id', user.id).single(),
      admin.from('billing_invoices').select('invoice_number').eq('order_id', orderId).single(),
    ]);
    if (orderError) throw orderError;
    if (invoiceError) throw invoiceError;
    if (order.status !== 'pending') return NextResponse.json({ error: 'This order is no longer awaiting payment. Refresh your billing page.' }, { status: 409 });
    if (order.metadata?.payment_initialization_uncertain === true) {
      return NextResponse.json({ error: 'We could not confirm the payment session. Please contact support before trying again.' }, { status: 409 });
    }
    const paymentClaim = await claimPaymentInitialization(admin, order.id);
    if (paymentClaim.status === 'ready') {
      return NextResponse.json({ authorizationUrl: paymentClaim.authorizationUrl, reference: order.provider_reference, orderId: order.id, invoiceNumber: invoice.invoice_number });
    }
    if (paymentClaim.status === 'busy') {
      return NextResponse.json({ error: 'Your payment session is being prepared. Please retry in a moment; do not start another payment.' }, { status: 409 });
    }

    const callbackUrl = new URL('/checkout/success', process.env.NEXT_PUBLIC_SITE_URL || request.url).toString();
    try {
      const payment = await provider.initialize({
        email: user.email,
        amount: Number(order.total),
        currency: order.currency,
        reference: order.provider_reference,
        callbackUrl,
        orderId: order.id,
        userId: user.id,
      });
      const authorizationUrl = await completePaymentInitialization(admin, order.id, paymentClaim.claimAt, payment.authorizationUrl);
      return NextResponse.json({ authorizationUrl, reference: order.provider_reference, orderId: order.id, invoiceNumber: invoice.invoice_number });
    } catch (providerError) {
      if (isAmbiguousPaymentInitializationError(providerError)) {
        try {
          await markPaymentInitializationUncertain(admin, order.id, paymentClaim.claimAt, order.metadata);
        } catch (reconciliationError) {
          console.error('Unable to hold ambiguous payment initialization for reconciliation', reconciliationError);
        }
        console.error('Payment initialization outcome is uncertain; automatic retry is blocked', providerError);
        return NextResponse.json({ error: 'We could not confirm whether the payment session was created. Please contact support before trying again.' }, { status: 409 });
      }
      try {
        await releasePaymentInitialization(admin, order.id, paymentClaim.claimAt);
      } catch (releaseError) {
        console.error('Payment initialization lease release failed', releaseError);
      }
      console.error('Payment provider initialization failed', providerError);
      return NextResponse.json({ error: customerMessages.paymentUnavailable }, { status: 502 });
    }
  } catch (error) {
    console.error('Billing initialization failed', error);
    return NextResponse.json({ error: 'We could not start checkout. Please try again shortly.' }, { status: 500 });
  }
}

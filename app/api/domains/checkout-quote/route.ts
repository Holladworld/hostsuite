import { NextResponse } from 'next/server';
import { createAdminSupabaseClient } from '@/lib/supabase-admin';
import { lookupDomainAvailability } from '@/lib/domains/rdap';
import { getWhoGoHostTldPricingForExtension } from '@/lib/providers/whogohost';
import { calculateDomainRetailPrice, isLiveVerifiedDomainRegistrationPrice } from '@/lib/domains/pricing';
import { getCheckoutProviderBlock, getProductProviderName } from '@/lib/billing/checkout-validation';
import { customerMessages } from '@/lib/customer-messages';

export const dynamic = 'force-dynamic';

function normalizeDomain(value: string): string {
  return value.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').split('/')[0].split('?')[0].split('#')[0];
}

function getTld(domain: string, configuredTlds: string[]): string {
  const normalized = configuredTlds.map((value) => value.startsWith('.') ? value : '.' + value)
    .sort((a, b) => b.length - a.length);
  return normalized.find((suffix) => domain.endsWith(suffix)) ?? '.' + domain.split('.').pop();
}

export async function GET(request: Request) {
  const domain = normalizeDomain(new URL(request.url).searchParams.get('domain') ?? '');
  if (!domain || domain.length > 253 || !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(domain)) {
    return NextResponse.json({ error: 'Enter a valid domain name.' }, { status: 400 });
  }

  try {
    const availability = await lookupDomainAvailability(domain, fetch, { cache: false });
    if (availability.status !== 'available') {
      return NextResponse.json({
        domain,
        available: availability.status === 'registered' ? false : null,
        purchaseReady: false,
        message: availability.status === 'registered'
          ? 'This domain is already registered.'
          : customerMessages.domainCheckFailed,
      }, { headers: { 'Cache-Control': 'no-store' } });
    }

    const admin = createAdminSupabaseClient();
    const { data: products, error: productError } = await admin.from('billing_products')
      .select('id,name,description,product_type,billing_mode,currency,price,interval,metadata')
      .eq('product_type', 'domain').eq('billing_mode', 'one_time').eq('active', true);
    if (productError) throw productError;

    const configuredTlds = (products ?? []).map((item) => {
      const metadata = item.metadata as Record<string, unknown> | null;
      return typeof metadata?.tld === 'string' ? metadata.tld.trim().toLowerCase() : '';
    }).filter(Boolean);
    const tld = getTld(domain, configuredTlds);
    const product = (products ?? []).find((item) => {
      const metadata = item.metadata as Record<string, unknown> | null;
      const configured = typeof metadata?.tld === 'string' ? metadata.tld.trim().toLowerCase() : '';
      return configured === tld || configured === tld.slice(1);
    }) ?? null;

    // This reseller account's supported source of truth is the bulk TLD
    // catalogue. Its individual /order/pricing/domains/* endpoint returns
    // HTTP 400 for this account, so checkout must re-read the bulk catalogue.
    const supplierQuote = await getWhoGoHostTldPricingForExtension(tld);
    if (!supplierQuote.ok) {
      console.error('Domain registration price lookup failed:', { domain, result: supplierQuote });
      return NextResponse.json({
        domain, tld, available: true, purchaseReady: false,
          message: customerMessages.domainPriceUnavailable,
      }, { headers: { 'Cache-Control': 'no-store' } });
    }
    const supplierTld = supplierQuote.data;
    const supplierPrices = supplierTld?.prices;
    if (!supplierPrices || !(['register', 'renew', 'transfer'] as const).every((operation) =>
      typeof supplierPrices[operation] === 'number' && Number.isFinite(supplierPrices[operation]) && supplierPrices[operation]! > 0
    )) {
      return NextResponse.json({
        domain, tld, available: true, purchaseReady: false,
        message: customerMessages.domainPriceUnavailable,
      }, { headers: { 'Cache-Control': 'no-store' } });
    }
    const supplierCost = supplierPrices.register!;

    if (!product) {
      return NextResponse.json({
        domain, tld, available: true, purchaseReady: false,
        message: customerMessages.domainNotForSale,
      }, { headers: { 'Cache-Control': 'no-store' } });
    }

    const providerName = getProductProviderName('domain', product.metadata);
    const providerBlock = getCheckoutProviderBlock('domain', providerName);
    if (providerBlock) {
      return NextResponse.json({
        domain, tld, available: true, purchaseReady: false,
        message: customerMessages.checkoutUnavailable
      }, { headers: { 'Cache-Control': 'no-store' } });
    }

    const { data: savedRows, error: savedError } = await admin.from('billing_domain_operation_prices')
      .select('operation,markup_pct,supplier_cost,retail_price,quote_status,verified_at')
      .eq('product_id', product.id).eq('term_years', 1).eq('active', true);
    if (savedError) throw savedError;
    const savedByOperation = new Map((savedRows ?? []).map((row) => [row.operation, row]));
    const allOperationsVerified = (['register', 'renew', 'transfer'] as const)
      .every((operation) => isLiveVerifiedDomainRegistrationPrice(savedByOperation.get(operation)));
    const registrationPrice = savedByOperation.get('register');
    if (!allOperationsVerified || !registrationPrice) {
      return NextResponse.json({
        domain, tld, available: true, purchaseReady: false,
        message: 'We could not confirm the current registration price. Please try again shortly.',
      }, { headers: { 'Cache-Control': 'no-store' } });
    }

    const markupPct = Number(registrationPrice.markup_pct);
    const retailPrice = calculateDomainRetailPrice(supplierCost, markupPct);
    return NextResponse.json({
      domain, tld, available: true, purchaseReady: true,
      product: {
        id: product.id, name: product.name, description: product.description,
        product_type: product.product_type, billing_mode: product.billing_mode,
        currency: product.currency, price: retailPrice, interval: product.interval,
      },
      message: 'Your domain is available and the registration price is confirmed.',
    }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('Domain checkout quote verification failed', error);
    return NextResponse.json({ error: 'We could not confirm this domain right now. Please try again shortly.' }, { status: 503 });
  }
}

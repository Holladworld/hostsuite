import { NextResponse } from 'next/server';
import { createAdminSupabaseClient } from '@/lib/supabase-admin';
import { lookupDomainAvailability } from '@/lib/domains/rdap';
import { getWhoGoHostTldPricingCatalogue } from '@/lib/providers/whogohost';
import { calculateDomainRetailPrice, isLiveVerifiedDomainRegistrationPrice } from '@/lib/domains/pricing';
import { getCheckoutProviderBlock, getProductProviderName } from '@/lib/billing/checkout-validation';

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
    const availability = await lookupDomainAvailability(domain);
    if (availability.status !== 'available') {
      return NextResponse.json({
        domain,
        available: availability.status === 'registered' ? false : null,
        purchaseReady: false,
        message: availability.status === 'registered'
          ? 'This domain is already registered.'
          : availability.message || 'The registry could not confirm availability. Please try again.',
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

    const providerName = getProductProviderName('domain', product.metadata);
    const providerBlock = getCheckoutProviderBlock('domain', providerName);
    if (providerBlock) {
      return NextResponse.json({
        domain, tld, available: true, purchaseReady: false,
        supplierQuotes: [{ operation: 'register', amount: null, verified: false }],
        message: providerBlock,
      }, { headers: { 'Cache-Control': 'no-store' } });
    }

    // This reseller account's supported source of truth is the bulk TLD
    // catalogue. Its individual /order/pricing/domains/* endpoint returns
    // HTTP 400 for this account, so checkout must re-read the bulk catalogue.
    const supplierCatalogue = await getWhoGoHostTldPricingCatalogue({ offset: 0, limit: 100 });
    if (!supplierCatalogue.ok) {
      return NextResponse.json({
        domain, tld, available: true, purchaseReady: false,
        supplierQuotes: [{ operation: 'register', amount: null, verified: false }],
        message: 'The latest supplier registration price could not be verified. No payment will be taken.',
      }, { headers: { 'Cache-Control': 'no-store' } });
    }
    const supplierTld = supplierCatalogue.data.rows.find((row) => row.tld === tld);
    const supplierCost = supplierTld?.prices.register;
    if (typeof supplierCost !== 'number' || !Number.isFinite(supplierCost) || supplierCost <= 0) {
      return NextResponse.json({
        domain, tld, available: true, purchaseReady: false,
        supplierQuotes: [{ operation: 'register', amount: null, verified: false }],
        message: 'The supplier has not provided a verified one-year registration price for this extension. No payment will be taken.',
      }, { headers: { 'Cache-Control': 'no-store' } });
    }

    if (!product) {
      return NextResponse.json({
        domain, tld, available: true, purchaseReady: false,
        supplierQuotes: [{ operation: 'register', amount: supplierCost, verified: true }],
        message: 'The registrar returned a price, but this extension is not configured in HostSuite checkout.',
      }, { headers: { 'Cache-Control': 'no-store' } });
    }

    const providerName = getProductProviderName('domain', product.metadata);
    const providerBlock = getCheckoutProviderBlock('domain', providerName);
    if (providerBlock) {
      return NextResponse.json({
        domain, tld, available: true, purchaseReady: false,
        supplierQuotes: [{ operation: 'register', amount: supplierCost, verified: true }],
        message: providerBlock,
      }, { headers: { 'Cache-Control': 'no-store' } });
    }

    const { data: savedRows, error: savedError } = await admin.from('billing_domain_operation_prices')
      .select('operation,markup_pct,supplier_cost,retail_price,quote_status,verified_at')
      .eq('product_id', product.id).eq('operation', 'register').eq('term_years', 1).eq('active', true).maybeSingle();
    if (savedError) throw savedError;
    if (!savedRows || !isLiveVerifiedDomainRegistrationPrice(savedRows)) {
      return NextResponse.json({
        domain, tld, available: true, purchaseReady: false,
        supplierQuotes: [{ operation: 'register', amount: supplierCost, verified: true }],
        message: 'Registration pricing has not been verified in HostSuite yet. No payment will be taken.',
      }, { headers: { 'Cache-Control': 'no-store' } });
    }

    const markupPct = Number(savedRows.markup_pct);
    const retailPrice = calculateDomainRetailPrice(supplierCost, markupPct);
    return NextResponse.json({
      domain, tld, available: true, purchaseReady: true,
      product: {
        id: product.id, name: product.name, description: product.description,
        product_type: product.product_type, billing_mode: product.billing_mode,
        currency: product.currency, price: retailPrice, interval: product.interval,
      },
      supplierQuotes: [{ operation: 'register', amount: supplierCost, verified: true }],
      pricing: { supplierCost, markupPct, retailPrice, quotedAt: new Date().toISOString() },
      message: 'The live registration price and Vobels markup are verified. The price will be checked again before payment.',
    }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('Domain checkout quote verification failed', error);
    return NextResponse.json({ error: 'We could not verify the registrar price right now. Please try again.' }, { status: 503 });
  }
}

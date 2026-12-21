import { NextResponse } from 'next/server';
import { createAdminSupabaseClient } from '@/lib/supabase-admin';
import { lookupDomainAvailability } from '@/lib/domains/rdap';
import { getWhoGoHostDomainPricing } from '@/lib/providers/whogohost';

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

    const operations = ['register', 'renew', 'transfer'] as const;
    const liveQuotes = await Promise.all(operations.map((operation) => getWhoGoHostDomainPricing(domain, operation)));
    const quoteAmounts = liveQuotes.map((quote) => quote.ok ? quote.data.amount : null);
    if (liveQuotes.some((quote) => !quote.ok)) {
      return NextResponse.json({
        domain, tld, available: true, purchaseReady: false,
        supplierQuotes: operations.map((operation, index) => ({ operation, amount: quoteAmounts[index], verified: false })),
        message: 'The domain appears available, but the registrar has not confirmed all required prices. You can enquire about registration; no payment will be taken.',
      }, { headers: { 'Cache-Control': 'no-store' } });
    }

    if (!product) {
      return NextResponse.json({
        domain, tld, available: true, purchaseReady: false,
        supplierQuotes: operations.map((operation, index) => ({ operation, amount: quoteAmounts[index], verified: true })),
        message: 'The registrar returned prices, but this extension has not been configured in HostSuite’s checkout catalogue. Please enquire to register it.',
      }, { headers: { 'Cache-Control': 'no-store' } });
    }

    const { data: savedRows, error: savedError } = await admin.from('billing_domain_operation_prices')
      .select('operation,supplier_cost,quote_status,verified_at')
      .eq('product_id', product.id).eq('term_years', 1).eq('active', true);
    if (savedError) throw savedError;

    const savedByOperation = new Map((savedRows ?? []).map((row) => [row.operation, row]));
    const allVerified = operations.every((operation, index) => {
      const row = savedByOperation.get(operation);
      return Boolean(row && row.quote_status === 'live_verified' && row.verified_at
        && Number(row.supplier_cost) > 0 && Math.abs(Number(row.supplier_cost) - Number(quoteAmounts[index])) < 0.01);
    });

    if (!allVerified) {
      return NextResponse.json({
        domain, tld, available: true, purchaseReady: false,
        supplierQuotes: operations.map((operation, index) => ({ operation, amount: quoteAmounts[index], verified: false })),
        message: 'Live supplier prices were returned, but they do not match all three verified catalogue prices yet. HostSuite will not take payment until the catalogue is reconciled.',
      }, { headers: { 'Cache-Control': 'no-store' } });
    }

    return NextResponse.json({
      domain, tld, available: true, purchaseReady: true,
      product: {
        id: product.id, name: product.name, description: product.description,
        product_type: product.product_type, billing_mode: product.billing_mode,
        currency: product.currency, price: Number(product.price), interval: product.interval,
      },
      supplierQuotes: operations.map((operation, index) => ({ operation, amount: quoteAmounts[index], verified: true })),
      message: 'Availability and supplier pricing are verified for checkout.',
    }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('Domain checkout quote verification failed', error);
    return NextResponse.json({ error: 'We could not verify the registrar price right now. Please try again.' }, { status: 503 });
  }
}

import { NextResponse } from 'next/server';
import { createAdminSupabaseClient } from '@/lib/supabase-admin';
import { lookupDomainAvailability } from '@/lib/domains/rdap';
import { getWhoGoHostDomainPricing } from '@/lib/providers/whogohost';

export const dynamic = 'force-dynamic';

const supportedTlds = ['.com.ng', '.com', '.ng'] as const;
type SupportedTld = typeof supportedTlds[number];

function normalizeQuery(value: string): string {
  return value.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').split('/')[0].split('?')[0].split('#')[0];
}

function validLabel(value: string): boolean {
  return value.length >= 1 && value.length <= 63
    && /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(value);
}

function domainCandidates(query: string): string[] | null {
  if (query.length > 253 || !query) return null;
  const suffix = supportedTlds.find((tld) => query.endsWith(tld));
  if (suffix) {
    const name = query.slice(0, -suffix.length);
    if (!validLabel(name)) return null;
    return [query, ...supportedTlds.filter((tld) => tld !== suffix).map((tld) => name + tld)];
  }
  if (query.includes('.')) return null;
  if (!validLabel(query)) return null;
  return supportedTlds.map((tld) => query + tld);
}

export async function GET(request: Request) {
  const query = normalizeQuery(new URL(request.url).searchParams.get('domain') ?? '');
  const candidates = domainCandidates(query);
  if (!candidates) return NextResponse.json({ error: 'Enter a valid name, such as yourbusiness, or a supported domain such as yourbusiness.com.' }, { status: 400 });

  try {
    const admin = createAdminSupabaseClient();
    const { data: products, error } = await admin.from('billing_products')
      .select('id,name,price,currency,metadata')
      .eq('product_type', 'domain')
      .eq('billing_mode', 'one_time')
      .eq('active', true);
    if (error) throw error;

    const productByTld = new Map((products ?? []).map((product) => [
      String((product.metadata as Record<string, unknown> | null)?.tld ?? ''),
      product,
    ]));
    const results = await Promise.all(candidates.map(async (domain) => {
      const tld = supportedTlds.find((suffix) => domain.endsWith(suffix)) as SupportedTld | undefined;
      const product = tld ? productByTld.get(tld) : undefined;
      if (!product) return { domain, tld: tld ?? null, status: 'pricing_unavailable', available: null, price: null, currency: 'NGN', productId: null, message: 'Pricing is not currently configured for this extension.' };
      const [lookup, liveQuote] = await Promise.all([
        lookupDomainAvailability(domain),
        getWhoGoHostDomainPricing(domain, 'register'),
      ]);
      const metadata = (product.metadata ?? {}) as Record<string, unknown>;
      const markupPct = Number(metadata.markup_pct);
      const hasMarkup = Number.isFinite(markupPct) && markupPct >= 0;
      const liveRetail = liveQuote.ok && hasMarkup
        ? Math.ceil((liveQuote.data.amount * (1 + markupPct / 100)) / 100) * 100
        : null;
      return {
        domain,
        tld,
        status: lookup.status,
        available: lookup.status === 'indeterminate' ? null : lookup.status === 'available',
        // Keep the checkout price aligned with the active catalogue until the
        // checkout RPC can persist a per-order live quote without mutating the
        // shared product price. Expose the live quote-derived retail for
        // diagnostics, but never advertise a different amount than checkout.
        price: Number(product.price),
        currency: product.currency,
        productId: product.id,
        pricingSource: liveRetail !== null && liveRetail === Number(product.price)
          ? 'whogohost_live_quote'
          : 'catalogue_price',
        supplierPrice: liveQuote.ok ? liveQuote.data.amount : null,
        liveRetailPrice: liveRetail,
        message: lookup.status === 'indeterminate' ? lookup.message : null,
        pricingMessage: liveQuote.ok ? null : liveQuote.message,
      };
    }));

    return NextResponse.json({ query, results }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('Domain search failed', error);
    return NextResponse.json({ error: 'We could not load domain options right now. Please try again.' }, { status: 500 });
  }
}

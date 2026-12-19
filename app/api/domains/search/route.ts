import { NextResponse } from 'next/server';
import { createAdminSupabaseClient } from '@/lib/supabase-admin';
import { lookupDomainAvailability } from '@/lib/domains/rdap';
import { getWhoGoHostDomainPricing } from '@/lib/providers/whogohost';

export const dynamic = 'force-dynamic';

function normalizeQuery(value: string): string {
  return value.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').split('/')[0].split('?')[0].split('#')[0];
}

function normalizeTld(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const tld = value.trim().toLowerCase().replace(/^\.+/, '');
  if (!/^(?:[a-z0-9-]+\.)*[a-z]{2,63}$/.test(tld)) return null;
  return `.${tld}`;
}

function validLabel(value: string): boolean {
  return value.length >= 1 && value.length <= 63
    && /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(value);
}

/** Build suggestions only from active, priced catalogue extensions. */
export function domainCandidates(query: string, supportedTlds: string[]): string[] | null {
  if (query.length > 253 || !query || supportedTlds.length === 0) return null;
  const suffix = supportedTlds.find((tld) => query.endsWith(tld));
  if (suffix) {
    const name = query.slice(0, -suffix.length);
    if (!validLabel(name)) return null;
    // Check the requested extension first, then offer other configured extensions as alternatives.
    return [query, ...supportedTlds.filter((tld) => tld !== suffix).map((tld) => name + tld)];
  }
  if (query.includes('.')) return null;
  if (!validLabel(query)) return null;
  return supportedTlds.map((tld) => query + tld);
}

export async function GET(request: Request) {
  const query = normalizeQuery(new URL(request.url).searchParams.get('domain') ?? '');
  if (!query || query.length > 253) {
    return NextResponse.json({ error: 'Enter a valid name, such as yourbusiness, or a supported domain such as yourbusiness.com.' }, { status: 400 });
  }

  try {
    const admin = createAdminSupabaseClient();
    const { data: products, error } = await admin.from('billing_products')
      .select('id,name,price,currency,metadata')
      .eq('product_type', 'domain')
      .eq('billing_mode', 'one_time')
      .eq('active', true);
    if (error) throw error;

    const productByTld = new Map();
    for (const product of products ?? []) {
      const metadata = product.metadata as Record<string, unknown> | null;
      const tld = normalizeTld(metadata?.tld);
      if (tld && Number.isFinite(Number(product.price)) && Number(product.price) > 0) productByTld.set(tld, product);
    }
    const supportedTlds = Array.from(productByTld.keys()).sort((a, b) => b.length - a.length);
    const candidates = domainCandidates(query, supportedTlds);
    if (!candidates) {
      return NextResponse.json({ error: 'Enter a valid name or choose an extension currently available in our domain catalogue.' }, { status: 400 });
    }

    const results = await Promise.all(candidates.map(async (domain) => {
      const tld = supportedTlds.find((suffix) => domain.endsWith(suffix));
      const product = tld ? productByTld.get(tld) : undefined;
      if (!product) return null;
      const [lookup, liveQuote] = await Promise.all([
        lookupDomainAvailability(domain),
        getWhoGoHostDomainPricing(domain, 'register'),
      ]);
      const isExactMatch = domain === query;
      // Exact requests remain visible even when the registry cannot verify them;
      // bare-name searches still show only positively confirmed available options.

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
        available: lookup.status === 'available',
        isExactMatch,
        price: Number(product.price),
        currency: product.currency,
        productId: product.id,
        pricingSource: liveRetail !== null && liveRetail === Number(product.price)
          ? 'whogohost_live_quote'
          : 'catalogue_price',
        supplierPrice: liveQuote.ok ? liveQuote.data.amount : null,
        liveRetailPrice: liveRetail,
        message: isExactMatch && lookup.status === 'indeterminate' ? lookup.message : null,
        pricingMessage: liveQuote.ok ? null : liveQuote.message,
      };
    }));

    return NextResponse.json({
      query,
      results: results.filter((result): result is NonNullable<typeof result> =>
        result !== null && (result.status === 'available' || (result.isExactMatch && (result.status === 'registered' || result.status === 'indeterminate')))),

    }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('Domain search failed', error);
    return NextResponse.json({ error: 'We could not load domain options right now. Please try again.' }, { status: 500 });
  }
}

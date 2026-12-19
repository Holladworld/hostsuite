import { NextResponse } from 'next/server';
import { createAdminSupabaseClient } from '@/lib/supabase-admin';
import { lookupDomainAvailability } from '@/lib/domains/rdap';
import { getWhoGoHostDomainPricing } from '@/lib/providers/whogohost';
import { domainCandidates } from '@/lib/domains/domain-candidates';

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

// Broad RDAP discovery list. These extensions can be checked against registry
// records even before their reseller pricing/checkout products are configured.
const COMMON_RDAP_TLDS = [
  '.com', '.net', '.org', '.biz', '.info', '.co', '.io', '.ai', '.app', '.dev',
  '.me', '.tv', '.xyz', '.online', '.site', '.store', '.tech', '.africa',
  '.uk', '.co.uk', '.org.uk', '.ca', '.us', '.de', '.fr', '.in',
  '.com.au', '.co.za', '.org.ng', '.name.ng', '.edu.ng', '.gov.ng',
  '.net.ng', '.sch.ng', '.mobi.ng', '.com.ng', '.ng',
];


export { domainCandidates } from '@/lib/domains/domain-candidates';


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

    const { data: registrationPrices, error: registrationPriceError } = await admin.from('billing_domain_operation_prices')
      .select('product_id,supplier_cost,retail_price,quote_status')
      .eq('operation','register').eq('term_years',1).eq('active',true);
    if (registrationPriceError) throw registrationPriceError;
    const registrationPriceByProduct = new Map((registrationPrices ?? []).map((row) => [row.product_id, row]));

    // Fetch registrar quotes for every discovered extension, not only extensions
    // already present in the checkout catalogue. Keep concurrency bounded to
    // avoid flooding the reseller API when searching a bare name.
    const defaultMarkup = Number(process.env.HOSTSUITE_DEFAULT_DOMAIN_MARKUP_PCT ?? 25);
    const fallbackMarkup = Number.isFinite(defaultMarkup) && defaultMarkup >= 0 && defaultMarkup <= 500 ? defaultMarkup : 25;
    const quoteByDomain = new Map<string, Awaited<ReturnType<typeof getWhoGoHostDomainPricing>> | null>();
    const quoteQueue = [...candidates];
    const quoteWorkers = Array.from({ length: Math.min(8, quoteQueue.length) }, async () => {
      while (quoteQueue.length) {
        const domain = quoteQueue.shift();
        if (!domain) continue;
        quoteByDomain.set(domain, await getWhoGoHostDomainPricing(domain, 'register'));
      }
    });
    await Promise.all(quoteWorkers);

    const results = await Promise.all(candidates.map(async (domain) => {
      const tld = [...supportedTlds, ...COMMON_RDAP_TLDS]
        .sort((a, b) => b.length - a.length)
        .find((suffix) => domain.endsWith(suffix))
        ?? `.${domain.split('.').pop()}`;
      const product = productByTld.get(tld);
      const [lookup] = await Promise.all([lookupDomainAvailability(domain)]);
      const liveQuote = quoteByDomain.get(domain) ?? null;
      const isExactMatch = domain === query;
      // Preserve the exact requested domain and all confirmed available alternatives.
      // RDAP availability is independent from registrar catalogue coverage.

      const metadata = (product?.metadata ?? {}) as Record<string, unknown>;
      const configuredMarkup = Number(metadata.markup_pct);
      const markupPct = Number.isFinite(configuredMarkup) && configuredMarkup >= 0 ? configuredMarkup : fallbackMarkup;
      const liveRetail = liveQuote?.ok
        ? Math.ceil((liveQuote.data.amount * (1 + markupPct / 100)) / 100) * 100
        : null;
      const savedRegistration = product ? registrationPriceByProduct.get(product.id) : null;
      const savedSupplierCost = savedRegistration ? Number(savedRegistration.supplier_cost) : Number(metadata.supplier_cost ?? 0);
      const supplierCostMatches = liveQuote?.ok && savedSupplierCost > 0 && Math.abs(liveQuote.data.amount - savedSupplierCost) < 0.01;
      // A domain is shown as available only when RDAP says it is free,
      // WhoGoHost returns a live registration quote, and that supplier cost
      // matches the verified supplier-cost basis in our active catalogue.
      // RDAP-only and unconfigured extensions must never be labelled available.
      const priceVerified = Boolean(product && supplierCostMatches);
      const confirmedAvailable = lookup.status === 'available' && priceVerified;
      const displayedPrice = priceVerified ? Number(product!.price) : null;
      const verificationMessage = lookup.status === 'available' && !priceVerified
        ? !liveQuote?.ok
          ? 'WhoGoHost could not confirm a live registration price. Availability is not confirmed for checkout.'
          : !product
            ? 'This extension is not configured in the HostSuite catalogue yet. Availability is not confirmed for checkout.'
            : 'WhoGoHost pricing does not match the verified catalogue supplier cost. Availability is temporarily withheld until pricing is refreshed.'
        : lookup.status === 'indeterminate' ? lookup.message : null;
      return {
        domain,
        tld,
        status: confirmedAvailable ? 'available' : lookup.status === 'registered' ? 'registered' : 'indeterminate',
        available: confirmedAvailable ? true : lookup.status === 'registered' ? false : null,
        isExactMatch,
        price: displayedPrice,
        currency: product?.currency ?? 'NGN',
        productId: product?.id ?? null,
        checkoutAvailable: confirmedAvailable,
        priceEstimated: false,
        priceMessage: verificationMessage,
        checkoutMessage: product && !liveQuote?.ok
          ? 'The registrar has not confirmed this extension for registration right now.'
          : product && !supplierCostMatches
            ? 'The registrar price has changed or the supplier cost has not been verified. Please check back shortly.'
            : null,
        pricingSource: !product ? (liveRetail !== null ? 'whogohost_live_quote_estimate' : 'unconfigured') : liveRetail !== null && liveRetail === Number(product.price)
          ? 'whogohost_live_quote'
          : 'catalogue_price',
        supplierPrice: liveQuote?.ok ? liveQuote.data.amount : null,
        liveRetailPrice: liveRetail,
        message: verificationMessage,
        pricingMessage: liveQuote && !liveQuote.ok ? liveQuote.message : null,
      };
    }));

    return NextResponse.json({
      query,
      results: results.filter((result): result is NonNullable<typeof result> =>
        result !== null && (result.status === 'available' || result.isExactMatch)),

    }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('Domain search failed', error);
    return NextResponse.json({ error: 'We could not load domain options right now. Please try again.' }, { status: 500 });
  }
}

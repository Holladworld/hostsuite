import { NextResponse } from 'next/server';
import { createAdminSupabaseClient } from '@/lib/supabase-admin';
import { lookupDomainAvailability } from '@/lib/domains/rdap';
import { getWhoGoHostDomainPricing, getWhoGoHostAvailableTlds } from '@/lib/providers/whogohost';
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
    // The reseller's live inventory is the authoritative source for bare-name
    // extension discovery. Fall back to configured catalogue/common RDAP TLDs
    // when the inventory endpoint is temporarily unavailable.
    const supplierInventory = await getWhoGoHostAvailableTlds();
    const supplierTlds = supplierInventory.ok ? supplierInventory.data.tlds : [];
    const discoveryTlds = Array.from(new Set([...supportedTlds, ...supplierTlds]));
    const candidates = domainCandidates(query, discoveryTlds);
    if (!candidates) {
      return NextResponse.json({ error: 'Enter a valid name or choose an extension currently available in our domain catalogue.' }, { status: 400 });
    }

    const { data: registrationPrices, error: registrationPriceError } = await admin.from('billing_domain_operation_prices')
      .select('product_id,operation,supplier_cost,retail_price,quote_status,verified_at')
      .eq('term_years',1).eq('active',true);
    if (registrationPriceError) throw registrationPriceError;
    const operationPricesByProduct = new Map<string, Map<string, {supplier_cost:number;retail_price:number;quote_status:string;verified_at:string|null}>>();
    for (const row of registrationPrices ?? []) {
      const byOperation = operationPricesByProduct.get(row.product_id) ?? new Map();
      byOperation.set(row.operation, row);
      operationPricesByProduct.set(row.product_id, byOperation);
    }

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
      const tld = [...discoveryTlds, ...COMMON_RDAP_TLDS]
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
      const savedOperations = product ? operationPricesByProduct.get(product.id) : null;
      const savedRegistration = savedOperations?.get('register');
      const allOperationsVerified = ['register','renew','transfer'].every((operation) => {
        const row = savedOperations?.get(operation);
        return Boolean(row && row.quote_status === 'live_verified' && row.verified_at && Number(row.supplier_cost) > 0);
      });
      const savedSupplierCost = savedRegistration ? Number(savedRegistration.supplier_cost) : 0;
      const supplierCostMatches = liveQuote?.ok && savedRegistration?.quote_status === 'live_verified'
        && Boolean(savedRegistration.verified_at) && savedSupplierCost > 0
        && Math.abs(liveQuote.data.amount - savedSupplierCost) < 0.01;
      // A domain is shown as available only when RDAP says it is free,
      // WhoGoHost returns a live registration quote, and that supplier cost
      // matches the verified supplier-cost basis in our active catalogue.
      // RDAP-only and unconfigured extensions must never be labelled available.
      const priceVerified = Boolean(product && allOperationsVerified && supplierCostMatches);
      const confirmedAvailable = lookup.status === 'available' && priceVerified;
      const displayedPrice = priceVerified ? Number(product!.price) : null;
      const verificationMessage = lookup.status === 'available' && !priceVerified
        ? !liveQuote?.ok
          ? 'The supplier could not confirm pricing for this extension. It is not offered for online purchase.'
          : !product
            ? 'A supplier quote was returned, but this extension has not been configured in the HostSuite catalogue.'
            : !allOperationsVerified
              ? 'Registration, renewal and transfer prices are not all live-verified in our catalogue.'
              : 'The registration price has changed or needs re-verification. Checkout is unavailable.'
        : lookup.status === 'indeterminate' ? lookup.message : null;
      return {
        domain,
        tld,
        status: confirmedAvailable ? 'available' : lookup.status === 'registered' ? 'registered' : lookup.status === 'available' && liveQuote?.ok ? 'pricing_unavailable' : 'indeterminate',
        available: confirmedAvailable ? true : lookup.status === 'registered' ? false : null,
        isExactMatch,
        price: displayedPrice,
        currency: product?.currency ?? 'NGN',
        productId: product?.id ?? null,
        checkoutAvailable: confirmedAvailable,
        priceEstimated: false,
        priceMessage: verificationMessage,
        checkoutMessage: !liveQuote?.ok
          ? 'The supplier has not confirmed this extension for registration.'
          : !product
            ? 'Supplier pricing exists, but this extension is not configured for HostSuite checkout.'
            : !allOperationsVerified
              ? 'All three operation prices must be live-verified before checkout is enabled.'
              : !supplierCostMatches
                ? 'The supplier registration price differs from the verified catalogue cost.'
                : null,
        pricingSource: !product ? (liveRetail !== null ? 'whogohost_live_quote_estimate' : 'unconfigured') : liveRetail !== null && liveRetail === Number(product.price)
          ? 'whogohost_live_quote'
          : 'catalogue_price',
        supplierPrice: liveQuote?.ok ? liveQuote.data.amount : null,
        liveRetailPrice: liveRetail,
        message: null,
        pricingMessage: null,
      };
    }));

    return NextResponse.json({
      query,
      // Return every checked extension for a bare-name search. Previously the
      // route discarded registered and indeterminate candidates, so a registry
      // timeout/rate limit across candidates produced a misleading empty result.
      // Exact-domain searches already contain a single candidate and must remain visible.
      results: results.filter((result): result is NonNullable<typeof result> => result !== null),

    }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('Domain search failed', error);
    return NextResponse.json({ error: 'We could not load domain options right now. Please try again.' }, { status: 500 });
  }
}

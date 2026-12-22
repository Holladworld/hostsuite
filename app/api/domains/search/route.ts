import { NextResponse } from 'next/server';
import { createAdminSupabaseClient } from '@/lib/supabase-admin';
import { lookupDomainAvailability } from '@/lib/domains/rdap';
import { domainCandidates } from '@/lib/domains/domain-candidates';
import { isLiveVerifiedDomainRegistrationPrice } from '@/lib/domains/pricing';
import { customerMessages } from '@/lib/customer-messages';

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

async function mapWithConcurrency<T, R>(items: T[], concurrency: number, task: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (true) {
      const index = cursor++;
      if (index >= items.length) return;
      results[index] = await task(items[index]);
    }
  }));
  return results;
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
  const params = new URL(request.url).searchParams;
  const query = normalizeQuery(params.get('domain') ?? '');
  const offset = Math.max(0, Math.min(8, Number.parseInt(params.get('offset') ?? '0', 10) || 0));
  const requestedLimit = Number.parseInt(params.get('limit') ?? '4', 10) || 4;
  const limit = Math.max(1, Math.min(8, requestedLimit));
  if (!query || query.length > 253) {
    return NextResponse.json({ error: 'Enter a valid name, such as yourbusiness, or a supported domain such as yourbusiness.com.' }, { status: 400 });
  }

  try {
    const admin = createAdminSupabaseClient();
    const productsQuery = admin.from('billing_products')
      .select('id,name,price,currency,metadata')
      .eq('product_type', 'domain')
      .eq('billing_mode', 'one_time')
      .eq('active', true);
    const pricesQuery = admin.from('billing_domain_operation_prices')
      .select('product_id,operation,supplier_cost,retail_price,quote_status,verified_at')
      .eq('term_years', 1)
      .eq('active', true);
    const [{ data: products, error }, { data: registrationPrices, error: registrationPriceError }] = await Promise.all([
      productsQuery,
      pricesQuery,
    ]);
    if (error) throw error;
    if (registrationPriceError) throw registrationPriceError;

    const productByTld = new Map();
    for (const product of products ?? []) {
      const metadata = product.metadata as Record<string, unknown> | null;
      const tld = normalizeTld(metadata?.tld);
      if (tld && Number.isFinite(Number(product.price)) && Number(product.price) > 0) productByTld.set(tld, product);
    }
    const supportedTlds = Array.from(productByTld.keys()).sort((a, b) => b.length - a.length);
    // Use one ranked extension list for both bare-name and exact-domain searches.
    // Match the longest known suffix first, so .com.ng/.org.ng/.name.ng are never
    // mistaken for the generic .ng extension.
    const priorityOrder = [
      '.com', '.com.ng', '.org', '.net', '.ng', '.africa',
      '.org.ng', '.name.ng', '.mobi.ng', '.net.ng', '.edu.ng',
      '.co', '.online', '.io',
    ];
    const rankedTlds = Array.from(new Set([...priorityOrder, ...supportedTlds, ...COMMON_RDAP_TLDS]));
    const suffixesLongestFirst = [...rankedTlds].sort((a, b) => b.length - a.length);
    const requestedTld = query.includes('.')
      ? suffixesLongestFirst.find((suffix) => query.endsWith(suffix)) ?? `.${query.split('.').pop()}`
      : null;
    const baseName = requestedTld ? query.slice(0, -requestedTld.length) : query;
    const candidateList = domainCandidates(baseName, rankedTlds);
    if (!candidateList) {
      return NextResponse.json({ error: 'Enter a valid name or choose an extension currently available in our domain catalogue.' }, { status: 400 });
    }

    const operationPricesByProduct = new Map<string, Map<string, {supplier_cost:number;retail_price:number;quote_status:string;verified_at:string|null}>>();
    for (const row of registrationPrices ?? []) {
      const byOperation = operationPricesByProduct.get(row.product_id) ?? new Map();
      byOperation.set(row.operation, row);
      operationPricesByProduct.set(row.product_id, byOperation);
    }

    const priorityRank = new Map(priorityOrder.map((tld, index) => [tld, index]));
    const rankedCandidates = [...candidateList].sort((a, b) => {
      const getTld = (domain: string) => suffixesLongestFirst.find((suffix) => domain.endsWith(suffix)) ?? '';
      const rank = (domain: string) => priorityRank.get(getTld(domain)) ?? priorityOrder.length;
      return rank(a) - rank(b);
    });
    // Both search modes use the same seven ranked alternatives; exact searches
    // simply keep the user's requested domain at the top.
    const allCandidates = requestedTld
      ? [query, ...rankedCandidates.filter((domain) => domain !== query).slice(0, 7)]
      : rankedCandidates.slice(0, 8);
    const candidates = allCandidates.slice(offset, offset + limit);
    const results = await mapWithConcurrency(candidates, 4, async (domain) => {
      const tld = suffixesLongestFirst.find((suffix) => domain.endsWith(suffix))
        ?? `.${domain.split('.').pop()}`;
      const product = productByTld.get(tld);
      const lookup = await lookupDomainAvailability(domain);
      const isExactMatch = domain === query;
      // Preserve the exact requested domain and all confirmed available alternatives.
      // RDAP availability is independent from registrar catalogue coverage.

      const savedOperations = product ? operationPricesByProduct.get(product.id) : null;
      const registrationPrice = savedOperations?.get('register');
      const operationsVerified = (['register', 'renew', 'transfer'] as const)
        .every((operation) => isLiveVerifiedDomainRegistrationPrice(savedOperations?.get(operation)));
      // Search only exposes purchase-ready domains when all three one-year
      // supplier operations have verified catalogue prices. Checkout repeats
      // the supplier check before any payment step.
      const priceVerified = Boolean(product && operationsVerified);
      const displayedPrice = lookup.status === 'available' && priceVerified ? Number(registrationPrice!.retail_price) : null;
      const verificationMessage = lookup.status === 'available' && !priceVerified
        ? !product
          ? customerMessages.domainNotForSale
          : customerMessages.domainPriceUnavailable
        : lookup.status === 'indeterminate' ? customerMessages.domainCheckFailed : null;
      return {
        domain,
        tld,
        status: lookup.status === 'available' ? 'available' : lookup.status === 'registered' ? 'registered' : 'indeterminate',
        available: lookup.status === 'available' ? true : lookup.status === 'registered' ? false : null,
        isExactMatch,
        price: displayedPrice,
        currency: product?.currency ?? 'NGN',
        productId: product?.id ?? null,
        checkoutAvailable: priceVerified && lookup.status === 'available',
        priceEstimated: false,
        priceMessage: verificationMessage,
        checkoutMessage: lookup.status !== 'available'
          ? 'Registry availability must be confirmed before checkout is enabled.'
          : !product
            ? 'This extension is not configured for HostSuite checkout.'
            : !operationsVerified
              ? 'All domain operation prices must be verified before checkout is enabled.'
              : null,
        pricingSource: product ? 'verified_catalogue' : 'unconfigured',
        message: null,
        pricingMessage: null,
      };
    });

    return NextResponse.json({
      query,
      results: results.filter((result): result is NonNullable<typeof result> =>
        result !== null && (result.isExactMatch || result.status === 'available'),
      ),
      nextOffset: offset + candidates.length < allCandidates.length ? offset + candidates.length : null,
      totalResults: allCandidates.length,
    }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('Domain search failed', error);
    return NextResponse.json({ error: 'We could not load domain options right now. Please try again.' }, { status: 500 });
  }
}

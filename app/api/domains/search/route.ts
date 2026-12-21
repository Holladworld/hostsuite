import { NextResponse } from 'next/server';
import { createAdminSupabaseClient } from '@/lib/supabase-admin';
import { lookupDomainAvailability } from '@/lib/domains/rdap';
import { domainCandidates } from '@/lib/domains/domain-candidates';
import { isLiveVerifiedDomainRegistrationPrice } from '@/lib/domains/pricing';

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
    // Registry discovery must not depend on the reseller inventory API. Keep bare-name
    // searches to a useful first page so one Worker invocation cannot fan out across
    // dozens of RDAP requests. Exact-domain searches remain unrestricted.
    const priorityTlds = ['.com', '.com.ng', '.ng', '.org', '.net', '.africa'];
    const discoveryTlds = Array.from(new Set([...priorityTlds, ...supportedTlds, ...COMMON_RDAP_TLDS]));
    const candidateList = domainCandidates(query, discoveryTlds);
    if (!candidateList) {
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

    const priorityOrder = [
      '.com', '.com.ng', '.org', '.ng', '.net', '.org.ng', '.name.ng', '.mobi.ng',
      '.net.ng', '.edu.ng', '.africa', '.co', '.online', '.io',
    ];
    const candidates = query.includes('.')
      ? Array.from(new Set([
          query,
          ...priorityTlds.map((tld) => `${query.split('.')[0]}${tld}`).filter((domain) => domain !== query),
        ]))
      : candidateList
        .sort((a, b) => {
          const rank = (domain: string) => {
            const suffix = priorityOrder.find((tld) => domain.endsWith(tld));
            return suffix ? priorityOrder.indexOf(suffix) : priorityOrder.length;
          };
          return rank(a) - rank(b);
        }).slice(0, 8);

    const results = await mapWithConcurrency(candidates, 2, async (domain) => {
      const tld = [...discoveryTlds, ...COMMON_RDAP_TLDS]
        .sort((a, b) => b.length - a.length)
        .find((suffix) => domain.endsWith(suffix))
        ?? `.${domain.split('.').pop()}`;
      const product = productByTld.get(tld);
      const lookup = await lookupDomainAvailability(domain);
      const isExactMatch = domain === query;
      // Preserve the exact requested domain and all confirmed available alternatives.
      // RDAP availability is independent from registrar catalogue coverage.

      const savedOperations = product ? operationPricesByProduct.get(product.id) : null;
      const registrationPrice = savedOperations?.get('register');
      const registrationVerified = isLiveVerifiedDomainRegistrationPrice(registrationPrice);
      // Search uses only the already-verified catalogue snapshot. The checkout
      // endpoint performs a fresh price confirmation before any payment step.
      const priceVerified = Boolean(product && registrationVerified);
      const displayedPrice = priceVerified ? Number(registrationPrice!.retail_price) : null;
      const verificationMessage = lookup.status === 'available' && !priceVerified
        ? !product
          ? 'This domain extension is not available for online registration yet.'
          : 'The registration price is not available right now. Please try again shortly.'
        : lookup.status === 'indeterminate' ? 'We could not confirm availability right now. Please try again shortly.' : null;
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
            : !registrationVerified
              ? 'The registration price must be verified before checkout is enabled.'
              : null,
        pricingSource: product ? 'verified_catalogue' : 'unconfigured',
        message: null,
        pricingMessage: null,
      };
    });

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

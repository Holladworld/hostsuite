import { NextResponse } from 'next/server';
import { getCloudflareContext } from '@opennextjs/cloudflare';
import { verifyAdmin } from '@/lib/supabase-server';
import { createAdminSupabaseClient } from '@/lib/supabase-admin';
import { getWhoGoHostTldPricingCatalogue, type WhoGoHostTldPriceRow, type WhoGoHostDomainPriceType } from '@/lib/providers/whogohost';
import { defaultDomainMarkup, calculateDomainRetailPrice } from '@/lib/domains/pricing';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

type Operation = WhoGoHostDomainPriceType;
type ExistingPrice = {
  id: string;
  product_id: string;
  operation: Operation;
  term_years: number;
  supplier_cost: number;
  retail_price: number;
  markup_pct: number;
  quote_status: string;
  verified_at: string | null;
};

function slugFor(tld: string) {
  return `domain-${tld.replace(/^\./, '').replace(/\./g, '-')}-registration-1y`;
}

function retail(cost: number, markup: number) {
  return cost > 0 ? calculateDomainRetailPrice(cost, markup) : 0;
}

async function runWithConcurrency<T>(items: T[], concurrency: number, task: (item: T) => Promise<void>) {
  let cursor = 0;
  const errors: string[] = [];
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (true) {
      const index = cursor++;
      if (index >= items.length) return;
      try { await task(items[index]); }
      catch (error) { errors.push(error instanceof Error ? error.message : 'Unknown catalogue update error.'); }
    }
  }));
  return errors;
}

export async function POST(request: Request) {
  let stage = 'authorization';
  try {
  let cronSecret = process.env.DOMAIN_CATALOGUE_CRON_SECRET;
  try {
    const runtime = getCloudflareContext().env as unknown as Record<string, string | undefined>;
    cronSecret = runtime.DOMAIN_CATALOGUE_CRON_SECRET || runtime.SUPABASE_SECRET_KEY || runtime.SUPABASE_SERVICE_ROLE_KEY || cronSecret;
  } catch { /* Local Node execution uses process.env. */ }
  const suppliedSecret = request.headers.get('x-domain-catalogue-secret');
  const cronAuthorized = Boolean(cronSecret && suppliedSecret && suppliedSecret === cronSecret);
  if (!cronAuthorized && !(await verifyAdmin())) {
    return NextResponse.json({ error: 'Admin only.' }, { status: 403 });
  }

  let batchOffset = 0;
  try {
    const payload = await request.clone().json() as { offset?: unknown };
    if (typeof payload.offset === 'number' && Number.isFinite(payload.offset)) batchOffset = Math.max(0, Math.floor(payload.offset));
  } catch { /* First batch may be sent without a JSON body. */ }

  stage = 'supplier_catalogue_fetch';
  const supplier = await getWhoGoHostTldPricingCatalogue({ offset: batchOffset, limit: 4 });
  if (!supplier.ok) {
    return NextResponse.json({
      success: false,
      supplier: 'whogohost',
      message: supplier.message,
      synced: 0,
    }, { status: 502 });
  }

  stage = 'database_client';
  const admin = createAdminSupabaseClient();
  stage = 'database_read_products';
  const { data: products, error: productsError } = await admin.from('billing_products')
    .select('id,name,slug,price,metadata,active')
    .eq('product_type', 'domain')
    .eq('billing_mode', 'one_time');
  if (productsError) throw productsError;

  stage = 'database_read_operation_prices';
  const { data: prices, error: pricesError } = await admin.from('billing_domain_operation_prices')
    .select('id,product_id,operation,term_years,supplier_cost,retail_price,markup_pct,quote_status,verified_at')
    .eq('active', true);
  if (pricesError) throw pricesError;

  const productByTld = new Map<string, { id: string; slug: string; metadata: Record<string, unknown> }>();
  for (const product of products ?? []) {
    const metadata = (product.metadata ?? {}) as Record<string, unknown>;
    if (typeof metadata.tld === 'string') productByTld.set(metadata.tld.toLowerCase(), {
      id: product.id, slug: product.slug, metadata,
    });
  }

  stage = 'catalogue_insert';
  const missing = supplier.data.rows.filter((row) => !productByTld.has(row.tld));
  if (missing.length) {
    const inserts = missing.map((row) => ({
      name: `${row.tld.toUpperCase()} Domain Registration`,
      slug: slugFor(row.tld),
      description: `One-year ${row.tld.toUpperCase()} domain registration.`,
      product_type: 'domain',
      billing_mode: 'one_time',
      currency: 'NGN',
      price: 0,
      interval: null,
      active: false,
      metadata: {
        provider: 'whogohost',
        tld: row.tld,
        term_years: 1,
        pricing_source: 'supplier_catalogue_sync',
      },
    }));
    const { data: inserted, error: insertError } = await admin.from('billing_products')
      .insert(inserts).select('id,slug,metadata');
    if (insertError) {
      // A second sync may have created the same TLD between the initial read and insert.
      const { data: refreshed, error: refreshError } = await admin.from('billing_products')
        .select('id,slug,metadata').eq('product_type', 'domain').eq('billing_mode', 'one_time');
      if (refreshError) throw refreshError;
      for (const product of refreshed ?? []) {
        const metadata = (product.metadata ?? {}) as Record<string, unknown>;
        if (typeof metadata.tld === 'string') productByTld.set(metadata.tld.toLowerCase(), {
          id: product.id, slug: product.slug, metadata,
        });
      }
      if (missing.some((row) => !productByTld.has(row.tld))) throw insertError;
    } else {
      for (const product of inserted ?? []) {
        const metadata = (product.metadata ?? {}) as Record<string, unknown>;
        if (typeof metadata.tld === 'string') productByTld.set(metadata.tld.toLowerCase(), {
          id: product.id, slug: product.slug, metadata,
        });
      }
    }
  }

  const existingByKey = new Map<string, ExistingPrice>();
  for (const row of (prices ?? []) as ExistingPrice[]) {
    existingByKey.set(`${row.product_id}:${row.operation}:${row.term_years}`, row);
  }

  const jobs: Array<{ row: WhoGoHostTldPriceRow; operation: Operation; years: number; productId: string }> = [];
  for (const row of supplier.data.rows) {
    const product = productByTld.get(row.tld);
    if (!product) continue;
    for (const operation of ['register', 'renew', 'transfer'] as Operation[]) {
      // A failed supplier lookup is not a zero price and must never erase a
      // previously verified operation price.
      if (row.prices[operation] === null) continue;
      for (const years of row.years) jobs.push({ row, operation, years, productId: product.id });
    }
  }

  stage = 'price_upsert';
  let changed = 0;
  let refreshed = 0;
  let unavailable = 0;
  const verifiedRegistrationProducts = new Set<string>();
  const errors = await runWithConcurrency(jobs, 8, async (job) => {
    const product = productByTld.get(job.row.tld)!;
    const key = `${job.productId}:${job.operation}:${job.years}`;
    const existing = existingByKey.get(key);
    const markup = existing ? Number(existing.markup_pct) : defaultDomainMarkup(job.row.tld);
    const cost = job.row.prices[job.operation] ?? 0;
    const isAvailable = cost > 0;
    const status = isAvailable ? 'live_verified' : 'unavailable';
    const customerPrice = retail(cost, markup);
    const unchanged = existing
      && Number(existing.supplier_cost) === cost
      && Number(existing.markup_pct) === markup
      && Number(existing.retail_price) === customerPrice
      && existing.quote_status === status;

    if (unchanged) {
      const { error } = await admin.from('billing_domain_operation_prices')
        .update({ verified_at: new Date().toISOString(), updated_at: new Date().toISOString() })
        .eq('id', existing.id);
      if (error) throw error;
      refreshed++;
      if (job.operation === 'register' && job.years === 1 && isAvailable) verifiedRegistrationProducts.add(job.productId);
      return;
    }

    const { error } = await admin.rpc('admin_upsert_domain_operation_price', {
      p_product_id: job.productId,
      p_operation: job.operation,
      p_term_years: job.years,
      p_supplier_cost: cost,
      p_markup_pct: markup,
      p_retail_price: customerPrice,
      p_quote_status: status,
      p_verified_at: new Date().toISOString(),
    });
    if (error) throw new Error(`${job.row.tld} ${job.operation} (${job.years}y): ${error.message}`);
    changed++;
    if (job.operation === 'register' && job.years === 1 && isAvailable) verifiedRegistrationProducts.add(job.productId);
    if (!isAvailable) unavailable++;
  });

  // Only activate after a positive one-year registration quote was
  // successfully persisted. Never deactivate an existing product because a
  // supplier lookup or database write failed; search and checkout independently
  // require a live-verified registration record.
  stage = 'product_activation';
  const activationProductIds = Array.from(new Set(
    supplier.data.rows
      .filter((row) => row.years.includes(1))
      .map((row) => productByTld.get(row.tld)?.id)
      .filter((id): id is string => Boolean(id))
      .filter((id) => verifiedRegistrationProducts.has(id)),
  ));
  if (activationProductIds.length) {
    // Activate all verified products in one database request. Per-product
    // updates exhausted Cloudflare's subrequest budget on the full inventory.
    const { error } = await admin.from('billing_products')
      .update({ active: true })
      .in('id', activationProductIds);
    if (error) throw error;
  }

  const supplierLookupErrors = supplier.data.rows.flatMap((row) =>
    (['register', 'renew', 'transfer'] as Operation[])
      .filter((operation) => Boolean(row.errors[operation]))
      .map((operation) => `${row.tld} ${operation}: ${row.errors[operation]}`),
  );
  const failed = errors.length + supplierLookupErrors.length;
  stage = 'complete';
  return NextResponse.json({
    success: failed === 0,
    supplier: 'whogohost',
    discovered: supplier.data.rawCount,
    batchDiscovered: supplier.data.rows.length,
    nextOffset: supplier.data.nextOffset,
    complete: supplier.data.complete,
    rawSupplierRows: supplier.data.rawCount,
    operationChecks: jobs.length + supplierLookupErrors.length,
    changed,
    refreshed,
    unavailable,
    failed,
    failedOperationLookups: supplierLookupErrors.length,
    errors: [...supplierLookupErrors, ...errors].slice(0, 30),
    syncedAt: new Date().toISOString(),
    message: failed
      ? 'The catalogue was partially synchronised. Failed entries were not marked verified.'
      : supplier.data.complete ? 'Supplier TLD catalogue and available operation prices synchronised.' : 'Supplier catalogue batch synchronised; more batches remain.',
  }, { status: failed ? 207 : 200, headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    const errorRecord = error && typeof error === 'object' ? error as Record<string, unknown> : null;
    const rawMessage = error instanceof Error
      ? error.message
      : typeof error === 'string'
        ? error
        : errorRecord && typeof errorRecord.message === 'string'
          ? errorRecord.message
          : 'Unexpected database or supplier error.';
    const diagnostic = errorRecord ? {
      code: typeof errorRecord.code === 'string' ? errorRecord.code : undefined,
      message: rawMessage,
      details: typeof errorRecord.details === 'string' ? errorRecord.details : undefined,
      hint: typeof errorRecord.hint === 'string' ? errorRecord.hint : undefined,
    } : { message: rawMessage };
    const safeMessage = JSON.stringify(diagnostic)
      .replace(/("(?:authorization|token|api[_ -]?key|secret|password)"\\s*:\\s*")[^"]*"/gi, '$1[redacted]"')
      .slice(0, 1000);
    console.error('[domain-pricing-sync] failed', { stage, error: safeMessage });
    return NextResponse.json({
      success: false,
      error: 'Supplier catalogue sync failed.',
      stage,
      details: safeMessage || 'An unexpected server error occurred.',
    }, { status: 500, headers: { 'Cache-Control': 'no-store' } });
  }
}

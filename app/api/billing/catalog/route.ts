import { NextResponse } from 'next/server';
import { z } from 'zod';
import { createAdminSupabaseClient } from '@/lib/supabase-admin';
import { getCheckoutProviderBlock, getProductProviderName, verifyHostingProductPlan } from '@/lib/billing/checkout-validation';
import { getAvailablePaymentProviders, getPaymentProvider } from '@/lib/payments/providers';
import { customerMessages } from '@/lib/customer-messages';
import { getWhoGoHostDomainPricing } from '@/lib/providers/whogohost';

const serviceSchema = z.enum(['domain', 'hosting', 'email', 'website']);

function getResourceLimits(metadata: unknown) {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) return undefined;
  const resources = (metadata as Record<string, unknown>).resources;
  if (!resources || typeof resources !== 'object' || Array.isArray(resources)) return undefined;
  const values = resources as Record<string, unknown>;
  const number = (key: string) => {
    const value = Number(values[key] ?? 0);
    return Number.isFinite(value) && value >= 0 ? value : 0;
  };
  return {
    diskGb: number('diskGb'),
    bandwidthGb: number('bandwidthGb'),
    ftpAccounts: number('ftpAccounts'),
    emailAccounts: number('emailAccounts'),
    databases: number('databases'),
    subdomains: number('subdomains'),
    addonDomains: number('addonDomains'),
  };
}

export async function GET(request: Request) {
  const parsed = serviceSchema.safeParse(new URL(request.url).searchParams.get('service'));
  if (!parsed.success) return NextResponse.json({ error: 'Choose a valid service category.' }, { status: 400 });

  try {
    const admin = createAdminSupabaseClient();
    const { data, error } = await admin.from('billing_products')
      .select('id,name,description,product_type,billing_mode,currency,price,interval,metadata')
      .eq('active', true)
      .eq('product_type', parsed.data)
      .eq('billing_mode', 'one_time')
      .order('price', { ascending: true });
    if (error) throw error;

    const products = data ?? [];
    let hostingOptions: unknown[] = [];
    let setupOptions: unknown[] = [];
    let managedPlans: unknown[] = [];
    if (parsed.data === 'domain') {
      const [{ data: hosting }, { data: setups }, { data: plans }] = await Promise.all([
        admin.from('billing_products').select('id,name,description,product_type,billing_mode,currency,price,interval,metadata').eq('active',true).eq('product_type','hosting').eq('billing_mode','one_time').order('price',{ascending:true}),
        admin.from('billing_products').select('id,name,description,product_type,billing_mode,currency,price,interval,metadata').eq('active',true).eq('product_type','managed_service').eq('billing_mode','one_time').order('price',{ascending:true}),
        admin.from('billing_products').select('id,name,description,product_type,billing_mode,currency,price,interval,metadata').eq('active',true).eq('product_type','managed_service').eq('billing_mode','subscription').eq('interval','yearly').order('price',{ascending:true}),
      ]);
      hostingOptions = await Promise.all((hosting ?? []).map(async ({metadata,...product}) => {
        const providerName = getProductProviderName('hosting', metadata);
        const providerBlock = getCheckoutProviderBlock('hosting', providerName);
        const providerReady = !providerBlock && await verifyHostingProductPlan(providerName, metadata);
        const values = metadata && typeof metadata === 'object' && !Array.isArray(metadata) ? metadata as Record<string, unknown> : {};
        const plans = values.providerPlans && typeof values.providerPlans === 'object' && !Array.isArray(values.providerPlans) ? values.providerPlans as Record<string, unknown> : {};
        const manualFulfilmentAvailable = typeof plans.truehost === 'string' && plans.truehost.trim().length > 0;
        return { ...product, checkoutAvailable: providerReady || manualFulfilmentAvailable, providerReady, manualFulfilmentAvailable, resources:getResourceLimits(metadata) };
      }));
      setupOptions = (setups ?? []).map(({metadata,...product}) => ({...product,setupKind:metadata?.setupKind,accountLimit:metadata?.accountLimit}));
      managedPlans = (plans ?? []).map(({metadata,...product}) => product);
    }
    let verifiedDomainProductIds = new Set<string>();
    if (parsed.data === 'domain' && products.length) {
      const { data: operationPrices, error: operationPriceError } = await admin.from('billing_domain_operation_prices')
        .select('product_id,operation,supplier_cost,quote_status,verified_at')
        .in('product_id', products.map((product) => product.id))
        .eq('term_years', 1).eq('active', true);
      if (operationPriceError) throw operationPriceError;
      const byProduct = new Map<string, Map<string, { supplier_cost: number; quote_status: string; verified_at: string | null }>>();
      for (const row of operationPrices ?? []) {
        const operations = byProduct.get(row.product_id) ?? new Map();
        operations.set(row.operation, row);
        byProduct.set(row.product_id, operations);
      }
      verifiedDomainProductIds = new Set(products.filter((product) => {
        const operations = byProduct.get(product.id);
        return ['register','renew','transfer'].every((operation) => {
          const row = operations?.get(operation);
          return Boolean(row && row.quote_status === 'live_verified' && row.verified_at && Number(row.supplier_cost) > 0);
        });
      }).map((product) => product.id));
    }

    // Catalogue visibility must not depend on live supplier probes or payment
    // configuration. Domain checkout additionally requires all three verified
    // one-year supplier operation prices before a product can be selected.
    const checks = await Promise.all(products.map(async (product) => {
      const providerName = getProductProviderName(parsed.data, product.metadata);
      const providerBlock = getCheckoutProviderBlock(parsed.data, providerName);
      const metadata = product.metadata && typeof product.metadata === 'object' && !Array.isArray(product.metadata)
        ? product.metadata as Record<string, unknown> : {};
      const plans = metadata.providerPlans && typeof metadata.providerPlans === 'object' && !Array.isArray(metadata.providerPlans)
        ? metadata.providerPlans as Record<string, unknown> : {};
      const manualFulfilmentAvailable = parsed.data === 'hosting'
        && typeof plans.truehost === 'string' && plans.truehost.trim().length > 0;
      const providerReady = parsed.data === 'hosting' && !providerBlock
        ? await verifyHostingProductPlan(providerName, product.metadata)
        : false;
      const domainPriceBlock = parsed.data === 'domain' && !verifiedDomainProductIds.has(product.id)
        ? customerMessages.domainNotForSale
        : null;
      const message = parsed.data === 'hosting'
        ? providerReady ? null : manualFulfilmentAvailable
          ? 'Self-service provisioning is not currently verified. Choose Managed Hosting by Vobels or try again later.'
          : providerBlock ? customerMessages.checkoutUnavailable : 'This hosting package is not verified for online fulfilment.'
        : providerBlock ? customerMessages.checkoutUnavailable : domainPriceBlock;
      return {
        available: parsed.data === 'hosting' ? providerReady || manualFulfilmentAvailable : !message,
        message,
        ...(parsed.data === 'hosting' ? { providerReady, manualFulfilmentAvailable } : {}),
      };
    }));

    // The fee is display metadata only here; the authoritative amount is
    // calculated by the checkout RPC. A fee-rule lookup/configuration problem
    // must not make the public catalogue unavailable.
    let checkoutFee = { percentageFee: 0, fixedFee: 0, feeCap: null as number | null };
    try {
      const provider = getPaymentProvider();
      const { data: feeRule, error: feeError } = await admin.from('billing_payment_fee_rules')
        .select('percentage_fee,fixed_fee,fee_cap,pass_to_customer')
        .eq('provider', provider.name)
        .eq('currency', 'NGN')
        .eq('active', true)
        .lte('starts_at', new Date().toISOString())
        .or(`ends_at.is.null,ends_at.gt.${new Date().toISOString()}`)
        .order('starts_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (feeError) throw feeError;
      checkoutFee = {
        percentageFee: feeRule?.pass_to_customer ? Number(feeRule.percentage_fee) : 0,
        fixedFee: feeRule?.pass_to_customer ? Number(feeRule.fixed_fee) : 0,
        feeCap: feeRule?.pass_to_customer && feeRule.fee_cap !== null ? Number(feeRule.fee_cap) : null,
      };
    } catch (feeError) {
      console.error('Public catalogue fee preview unavailable; checkout will calculate the authoritative fee:', feeError);
    }

    const firstBlocked = checks.find((check) => !check.available);
    return NextResponse.json({
      ...(parsed.data === 'domain' ? { hostingOptions, setupOptions, managedPlans } : {}),
      products: products.map(({ metadata, ...product }, index) => ({
        ...product,
        checkoutAvailable: checks[index].available,
        checkoutMessage: checks[index].message,
        ...(parsed.data === 'hosting' ? { resources: getResourceLimits(metadata), providerReady: checks[index].providerReady, manualFulfilmentAvailable: checks[index].manualFulfilmentAvailable } : {}),
      })),
      availabilityMessage: products.length === 0 ? 'No active products are configured in the HostSuite billing catalogue.' : null,
      checkoutAvailabilityMessage: firstBlocked?.message ?? null,
      checkoutFee,
      paymentProviders: getAvailablePaymentProviders(),
    }, {
      headers: { 'Cache-Control': 'no-store' },
    });
  } catch (error) {
    console.error('Public service catalogue lookup failed', error);
    return NextResponse.json({ error: 'We could not load available services right now.' }, { status: 500 });
  }
}

import { NextResponse } from 'next/server';
import { z } from 'zod';
import { createAdminSupabaseClient } from '@/lib/supabase-admin';
import { getCheckoutProviderBlock, getProductProviderName, verifyHostingProductPlan } from '@/lib/billing/checkout-validation';
import { getPaymentProvider } from '@/lib/payments/providers';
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
    emailAccounts: number('emailAccounts'),
    databases: number('databases'),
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
    const provider = getPaymentProvider();
    const now = new Date().toISOString();
    const { data: feeRule, error: feeError } = await admin.from('billing_payment_fee_rules')
      .select('percentage_fee,fixed_fee,fee_cap,pass_to_customer')
      .eq('provider', provider.name)
      .eq('currency', 'NGN')
      .eq('active', true)
      .lte('starts_at', now)
      .or(`ends_at.is.null,ends_at.gt.${now}`)
      .order('starts_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (feeError) throw feeError;
    const checkoutFee = {
      percentageFee: feeRule?.pass_to_customer ? Number(feeRule.percentage_fee) : 0,
      fixedFee: feeRule?.pass_to_customer ? Number(feeRule.fixed_fee) : 0,
      feeCap: feeRule?.pass_to_customer && feeRule.fee_cap !== null ? Number(feeRule.fee_cap) : null,
    };
    const checks = await Promise.all(products.map(async (product) => {
      const providerName = getProductProviderName(parsed.data, product.metadata);
      const providerBlock = getCheckoutProviderBlock(parsed.data, providerName);
      if (providerBlock) return { available: false, message: providerBlock };
      if (parsed.data === 'domain' && (providerName === 'whogohost' || providerName === 'go54')) {
        const metadata = product.metadata && typeof product.metadata === 'object'
          ? product.metadata as Record<string, unknown>
          : {};
        const tld = typeof metadata.tld === 'string' ? metadata.tld.trim() : '';
        if (!tld) return { available: false, message: 'This domain extension has no verified registrar pricing configuration yet.' };
        const quote = await getWhoGoHostDomainPricing(`hostsuite-readiness-test${tld.startsWith('.') ? tld : `.${tld}`}`, 'register');
        if (!quote.ok) return { available: false, message: 'The registrar could not confirm this extension for registration right now. Your price is still shown, but checkout is temporarily unavailable.' };
      }
      if (parsed.data === 'hosting' && !(await verifyHostingProductPlan(providerName, product.metadata))) {
        return { available: false, message: 'This hosting package has not yet been verified against the connected provider account.' };
      }
      return { available: true, message: null };
    }));
    const firstBlocked = checks.find((check) => !check.available);

    // Keep catalogue visibility separate from fulfilment readiness. A configured
    // product and its price remain visible even when its supplier cannot fulfil it.
    return NextResponse.json({
      products: products.map(({ metadata, ...product }, index) => ({
        ...product,
        checkoutAvailable: checks[index].available,
        checkoutMessage: checks[index].message,
        ...(parsed.data === 'hosting' ? { resources: getResourceLimits(metadata) } : {}),
      })),
      availabilityMessage: products.length === 0 ? 'No active products are configured in the HostSuite billing catalogue.' : null,
      checkoutAvailabilityMessage: firstBlocked?.message ?? null,
      checkoutFee,
    }, {
      headers: { 'Cache-Control': 'no-store' },
    });
  } catch (error) {
    console.error('Public service catalogue lookup failed', error);
    return NextResponse.json({ error: 'We could not load available services right now.' }, { status: 500 });
  }
}

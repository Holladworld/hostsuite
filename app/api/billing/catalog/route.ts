import { NextResponse } from 'next/server';
import { z } from 'zod';
import { createAdminSupabaseClient } from '@/lib/supabase-admin';
import { getCheckoutProviderBlock, getProductProviderName, verifyHostingProductPlan } from '@/lib/billing/checkout-validation';

const serviceSchema = z.enum(['domain', 'hosting', 'email', 'website']);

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
    const checks = await Promise.all(products.map(async (product) => {
      const providerName = getProductProviderName(parsed.data, product.metadata);
      const providerBlock = getCheckoutProviderBlock(parsed.data, providerName);
      if (providerBlock) return { available: false, message: providerBlock };
      if (parsed.data === 'hosting' && !(await verifyHostingProductPlan(providerName, product.metadata))) {
        return { available: false, message: 'This hosting package has not yet been verified against the connected provider account.' };
      }
      return { available: true, message: null };
    }));
    const available = products.filter((_, index) => checks[index].available);
    const firstBlocked = checks.find((check) => !check.available);
    const availabilityMessage = available.length > 0 || !firstBlocked ? null : firstBlocked.message;

    return NextResponse.json({
      products: available.map(({ metadata, ...product }) => ({
        ...product,
        ...(parsed.data === 'hosting' ? {
          resources: {
            diskGb: Number(metadata?.resources?.diskGb ?? 0),
            bandwidthGb: Number(metadata?.resources?.bandwidthGb ?? 0),
            emailAccounts: Number(metadata?.resources?.emailAccounts ?? 0),
            databases: Number(metadata?.resources?.databases ?? 0),
            addonDomains: Number(metadata?.resources?.addonDomains ?? 0),
          },
        } : {}),
      })),
      availabilityMessage,
    }, {
      headers: { 'Cache-Control': 'no-store' },
    });
  } catch (error) {
    console.error('Public service catalogue lookup failed', error);
    return NextResponse.json({ error: 'We could not load available services right now.' }, { status: 500 });
  }
}

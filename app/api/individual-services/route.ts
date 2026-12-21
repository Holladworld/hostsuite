import { NextResponse } from 'next/server';
import { createAdminSupabaseClient } from '@/lib/supabase-admin';
import { createServerSupabaseClient } from '@/lib/supabase-server';
import { getAvailablePaymentProviders } from '@/lib/payments/providers';

export const dynamic = 'force-dynamic';

function includedInPlan(product: { metadata: Record<string, unknown> | null }, planKeys: Set<string>) {
  const kind = String(product.metadata?.service_kind ?? '');
  const setupKind = String(product.metadata?.setupKind ?? '');
  if (planKeys.has('starter_ops') || planKeys.has('managed_growth')) {
    if (kind === 'backup_monthly' || kind === 'backup_weekly' || setupKind === 'email_setup') return true;
  }
  if (planKeys.has('managed_growth') && [
    'website_business_audit',
    'ga4_setup',
    'search_console_setup',
    'availability_monitoring',
  ].includes(kind)) return true;
  return false;
}

export async function GET() {
  try {
    const admin = createAdminSupabaseClient();
    const sessionClient = await createServerSupabaseClient();
    const { data: { user } } = await sessionClient.auth.getUser();
    let planKeys = new Set<string>();
    if (user) {
      const { data: subscriptions, error: subscriptionError } = await admin.from('billing_subscriptions')
        .select('product_id')
        .eq('user_id', user.id)
        .eq('status', 'active');
      if (subscriptionError) throw subscriptionError;
      const productIds = (subscriptions ?? []).map((subscription) => subscription.product_id).filter(Boolean);
      if (productIds.length) {
        const { data: planProducts, error: planProductsError } = await admin.from('billing_products')
          .select('metadata')
          .in('id', productIds);
        if (planProductsError) throw planProductsError;
        planKeys = new Set((planProducts ?? []).map((product) => String(product.metadata?.plan_key ?? '')).filter(Boolean));
      }
    }
    const { data, error } = await admin.from('billing_products')
      .select('id,name,description,price,currency,product_type,metadata')
      .eq('active', true)
      .eq('metadata->>catalogue_group', 'individual')
      .eq('metadata->>fulfilment', 'manual')
      .order('price', { ascending: true });
    if (error) throw error;

    return NextResponse.json({
      paymentProviders: getAvailablePaymentProviders(),
      products: (data ?? []).map((product) => ({
        id: product.id,
        name: product.name,
        description: product.description,
        price: Number(product.price),
        currency: product.currency,
        productType: product.product_type,
        setupKind: typeof product.metadata?.setupKind === 'string' ? product.metadata.setupKind : null,
        accountLimit: typeof product.metadata?.accountLimit === 'number' ? product.metadata.accountLimit : null,
        group: String(product.metadata?.service_group ?? 'other'),
        servicePeriod: typeof product.metadata?.service_period === 'string' ? product.metadata.service_period : null,
        includedInPlan: includedInPlan(product, planKeys),
      })),
    }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('Individual services catalogue lookup failed', error);
    return NextResponse.json({ error: 'We could not load individual services right now.' }, { status: 500 });
  }
}

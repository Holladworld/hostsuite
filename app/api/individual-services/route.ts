import { NextResponse } from 'next/server';
import { createAdminSupabaseClient } from '@/lib/supabase-admin';
import { createServerSupabaseClient } from '@/lib/supabase-server';
import { getAvailablePaymentProviders } from '@/lib/payments/providers';
import { getUptimeRobotConfig, getUptimeRobotWebhookConfig } from '@/lib/providers/uptimerobot';

export const dynamic = 'force-dynamic';

function includedInPlan(product: { metadata: Record<string, unknown> | null }, includedKinds: Set<string>) {
  const kind = String(product.metadata?.service_kind ?? '');
  const setupKind = String(product.metadata?.setupKind ?? '');
  return includedKinds.has(kind) || includedKinds.has(setupKind);
}

export async function GET() {
  try {
    const admin = createAdminSupabaseClient();
    const sessionClient = await createServerSupabaseClient();
    const { data: { user } } = await sessionClient.auth.getUser();
    let includedKinds = new Set<string>();
    if (user) {
      const { data: subscriptions, error: subscriptionError } = await admin.from('billing_subscriptions')
        .select('product_id')
        .eq('user_id', user.id)
        .eq('status', 'active')
        .gt('current_period_end', new Date().toISOString());
      if (subscriptionError) throw subscriptionError;
      const productIds = (subscriptions ?? []).map((subscription) => subscription.product_id).filter(Boolean);
      if (productIds.length) {
        const { data: planProducts, error: planProductsError } = await admin.from('billing_products')
          .select('metadata')
          .in('id', productIds);
        if (planProductsError) throw planProductsError;
        includedKinds = new Set((planProducts ?? []).flatMap((product) =>
          Array.isArray(product.metadata?.included_service_kinds)
            ? product.metadata.included_service_kinds.filter((kind: unknown): kind is string => typeof kind === 'string')
            : [],
        ));
      }
    }
    const uptimeRobotReady = Boolean(getUptimeRobotConfig() && getUptimeRobotWebhookConfig());
    const { data, error } = await admin.from('billing_products')
      .select('id,name,description,price,currency,product_type,metadata,active')
      .eq('metadata->>catalogue_group', 'individual')
      .order('price', { ascending: true });
    if (error) throw error;

    return NextResponse.json({
      paymentProviders: getAvailablePaymentProviders(),
      products: (data ?? []).map((product) => ({
        id: product.id,
        active: product.active,
        availableForPurchase: product.active && (product.metadata?.fulfilment === 'manual' || (product.metadata?.service_kind === 'availability_monitoring' && product.metadata?.fulfilment === 'uptimerobot' && uptimeRobotReady)),
        name: product.name,
        description: product.description,
        price: Number(product.price),
        currency: product.currency,
        productType: product.product_type,
        setupKind: typeof product.metadata?.setupKind === 'string' ? product.metadata.setupKind : null,
        serviceKind: typeof product.metadata?.service_kind === 'string' ? product.metadata.service_kind : null,
        accountLimit: typeof product.metadata?.accountLimit === 'number' ? product.metadata.accountLimit : null,
        group: String(product.metadata?.service_group ?? 'other'),
        servicePeriod: typeof product.metadata?.service_period === 'string' ? product.metadata.service_period : null,
        includedInPlan: includedInPlan(product, includedKinds),
      })),
    }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('Individual services catalogue lookup failed', error);
    return NextResponse.json({ error: 'We could not load individual services right now.' }, { status: 500 });
  }
}

import { NextResponse } from 'next/server';
import { createAdminSupabaseClient } from '@/lib/supabase-admin';
import { getAvailablePaymentProviders } from '@/lib/payments/providers';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const admin = createAdminSupabaseClient();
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
      })),
    }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('Individual services catalogue lookup failed', error);
    return NextResponse.json({ error: 'We could not load individual services right now.' }, { status: 500 });
  }
}

import { NextResponse } from 'next/server';
import { z } from 'zod';
import { verifyAdmin } from '@/lib/supabase-server';
import { createAdminSupabaseClient } from '@/lib/supabase-admin';
import { getWhoGoHostDomainPricing } from '@/lib/providers/whogohost';

export const dynamic = 'force-dynamic';

const updateSchema = z.object({
  productId: z.string().uuid(),
  supplierCost: z.number().positive().max(100000000),
  markupPct: z.number().min(0).max(500),
}).strict();

function retailPrice(cost: number, markup: number): number {
  // Round to the nearest ₦100 so public prices remain clean.
  return Math.round((cost * (1 + markup / 100)) / 100) * 100;
}

export async function GET() {
  if (!(await verifyAdmin())) return NextResponse.json({ error: 'Admin only.' }, { status: 403 });
  try {
    const admin = createAdminSupabaseClient();
    const { data, error } = await admin.from('billing_products')
      .select('id,name,slug,price,currency,metadata,active')
      .eq('product_type', 'domain')
      .eq('billing_mode', 'one_time')
      .order('name');
    if (error) throw error;

    const products = await Promise.all((data ?? []).map(async (product) => {
      const metadata = (product.metadata ?? {}) as Record<string, unknown>;
      const tld = typeof metadata.tld === 'string' ? metadata.tld : '';
      const quote = tld ? await getWhoGoHostDomainPricing(`hostsuite-pricing-test${tld}`, 'register') : null;
      return {
        id: product.id,
        name: product.name,
        slug: product.slug,
        active: product.active,
        retailPrice: Number(product.price),
        supplierCost: Number(metadata.supplier_cost ?? 0),
        markupPct: Number(metadata.markup_pct ?? 0),
        tld,
        liveSupplierCost: quote?.ok ? quote.data.amount : null,
        quoteStatus: quote?.ok ? 'live' : 'unavailable',
        quoteMessage: quote && !quote.ok ? quote.message : null,
      };
    }));
    return NextResponse.json({ products }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('Admin domain pricing lookup failed', error);
    return NextResponse.json({ error: 'Unable to load domain pricing.' }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  if (!(await verifyAdmin())) return NextResponse.json({ error: 'Admin only.' }, { status: 403 });
  const parsed = updateSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'Enter a valid supplier cost and markup percentage.' }, { status: 400 });

  try {
    const admin = createAdminSupabaseClient();
    const { data: product, error: lookupError } = await admin.from('billing_products')
      .select('id,name,price,currency,metadata')
      .eq('id', parsed.data.productId)
      .eq('product_type', 'domain')
      .single();
    if (lookupError || !product) return NextResponse.json({ error: 'Domain product not found.' }, { status: 404 });

    const metadata = { ...((product.metadata ?? {}) as Record<string, unknown>),
      supplier_cost: parsed.data.supplierCost,
      markup_pct: parsed.data.markupPct,
      pricing_source: 'admin_managed_supplier_cost',
      pricing_updated_at: new Date().toISOString(),
    };
    const price = retailPrice(parsed.data.supplierCost, parsed.data.markupPct);
    const { error } = await admin.from('billing_products')
      .update({ price, metadata, updated_at: new Date().toISOString() })
      .eq('id', product.id);
    if (error) throw error;
    return NextResponse.json({ success: true, productId: product.id, supplierCost: parsed.data.supplierCost, markupPct: parsed.data.markupPct, retailPrice: price });
  } catch (error) {
    console.error('Admin domain pricing update failed', error);
    return NextResponse.json({ error: 'Unable to update domain pricing.' }, { status: 500 });
  }
}

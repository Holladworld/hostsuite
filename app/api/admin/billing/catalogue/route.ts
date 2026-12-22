import { NextResponse } from 'next/server';
import { z } from 'zod';
import { verifyAdmin } from '@/lib/supabase-server';
import { createAdminSupabaseClient } from '@/lib/supabase-admin';

export const dynamic = 'force-dynamic';

export async function GET() {
  if (!(await verifyAdmin())) return NextResponse.json({ error: 'Admin only.' }, { status: 403 });
  try {
    const admin = createAdminSupabaseClient();
    const { data, error } = await admin.from('billing_products')
      .select('id,name,description,price,currency,active,metadata')
      .eq('metadata->>catalogue_group', 'individual')
      .order('name', { ascending: true });
    if (error) throw error;
    return NextResponse.json({ products: data ?? [] }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('Admin individual catalogue lookup failed', error);
    return NextResponse.json({ error: 'Unable to load the individual services catalogue.' }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  if (!(await verifyAdmin())) return NextResponse.json({ error: 'Admin only.' }, { status: 403 });
  const parsed = z.object({
    id: z.string().uuid(),
    name: z.string().trim().min(2).max(120),
    description: z.string().trim().max(1200),
    price: z.number().finite().min(1).max(100000000),
    active: z.boolean(),
  }).strict().safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'Enter a valid service name, description, price and availability.' }, { status: 400 });

  try {
    const admin = createAdminSupabaseClient();
    const { data: existing, error: lookupError } = await admin.from('billing_products')
      .select('id,metadata,product_type,billing_mode')
      .eq('id', parsed.data.id)
      .eq('metadata->>catalogue_group', 'individual')
      .maybeSingle();
    if (lookupError) throw lookupError;
    if (!existing || !['other', 'managed_service'].includes(existing.product_type) || existing.billing_mode !== 'one_time') {
      return NextResponse.json({ error: 'This catalogue item cannot be edited here.' }, { status: 404 });
    }
    if (existing.metadata?.fulfilment === 'provider_unverified' && parsed.data.active) {
      return NextResponse.json({ error: 'Verify the provider fulfilment process before making this service purchasable.' }, { status: 409 });
    }
    const { data, error } = await admin.from('billing_products')
      .update({
        name: parsed.data.name,
        description: parsed.data.description || null,
        price: parsed.data.price,
        active: parsed.data.active,
        updated_at: new Date().toISOString(),
      })
      .eq('id', parsed.data.id)
      .select('id,name,description,price,currency,active,metadata')
      .single();
    if (error) throw error;
    return NextResponse.json({ success: true, product: data });
  } catch (error) {
    console.error('Admin individual catalogue update failed', error);
    return NextResponse.json({ error: 'Unable to save this catalogue item.' }, { status: 500 });
  }
}

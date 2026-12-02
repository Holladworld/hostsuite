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
      .select('slug,active,metadata')
      .eq('product_type', 'managed_service')
      .eq('billing_mode', 'subscription');
    if (error) throw error;
    const products = (data ?? []).filter((product) => ['launch', 'standard'].includes(String(product.metadata?.pricing_stage)));
    const standardActive = products.some((product) => product.metadata?.pricing_stage === 'standard' && product.active);
    const launchActive = products.some((product) => product.metadata?.pricing_stage === 'launch' && product.active);
    return NextResponse.json({
      stage: standardActive ? 'standard' : launchActive ? 'launch' : 'unconfigured',
      products,
    }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('Managed plan pricing stage lookup failed', error);
    return NextResponse.json({ error: 'Unable to load managed-plan pricing stage.' }, { status: 500 });
  }
}

export async function POST(request: Request) {
  if (!(await verifyAdmin())) return NextResponse.json({ error: 'Admin only.' }, { status: 403 });
  const parsed = z.object({ stage: z.enum(['launch', 'standard']) }).safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'Choose a valid pricing stage.' }, { status: 400 });
  try {
    const admin = createAdminSupabaseClient();
    const { error } = await admin.rpc('set_managed_plan_pricing_stage', { p_stage: parsed.data.stage });
    if (error) {
      if (error.message.includes('MANAGED_PLAN_CATALOGUE_INCOMPLETE')) {
        return NextResponse.json({ error: 'Both plans must be configured for this pricing stage before it can be activated.' }, { status: 409 });
      }
      throw error;
    }
    return NextResponse.json({ success: true, stage: parsed.data.stage });
  } catch (error) {
    console.error('Managed plan pricing stage update failed', error);
    return NextResponse.json({ error: 'Unable to switch managed-plan pricing stage.' }, { status: 500 });
  }
}

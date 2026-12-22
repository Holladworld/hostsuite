import { NextResponse } from 'next/server';
import { z } from 'zod';
import { verifyAdmin } from '@/lib/supabase-server';
import { createAdminSupabaseClient } from '@/lib/supabase-admin';

export const dynamic = 'force-dynamic';

const planKeys = ['starter_ops', 'managed_growth'] as const;
const intervals = ['monthly', 'quarterly', 'yearly'] as const;

export async function GET() {
  if (!(await verifyAdmin())) return NextResponse.json({ error: 'Admin only.' }, { status: 403 });
  try {
    const admin = createAdminSupabaseClient();
    const { data, error } = await admin.from('billing_products')
      .select('id,name,price,interval,active,metadata')
      .eq('product_type', 'managed_service')
      .eq('billing_mode', 'subscription')
      .in('metadata->>plan_key', [...planKeys]);
    if (error) throw error;
    const plans = planKeys.map((planKey) => {
      const rows = (data ?? []).filter((row) => row.metadata?.plan_key === planKey);
      const source = rows.find((row) => row.metadata?.pricing_stage === 'launch') ?? rows[0];
      const metadata = source?.metadata ?? {};
      const standard = Object.fromEntries(intervals.map((interval) => {
        const row = rows.find((item) => item.metadata?.pricing_stage === 'standard' && item.interval === interval);
        return [interval, row ? Number(row.price) : null];
      }));
      const launch = rows.find((row) => row.metadata?.pricing_stage === 'launch' && row.interval === 'yearly');
      return {
        planKey,
        name: typeof metadata.public_name === 'string' ? metadata.public_name : (planKey === 'starter_ops' ? 'Starter Ops' : 'Managed Growth'),
        tagline: typeof metadata.tagline === 'string' ? metadata.tagline : '',
        features: Array.isArray(metadata.features) ? metadata.features.filter((item: unknown): item is string => typeof item === 'string') : [],
        includedServiceKinds: Array.isArray(metadata.included_service_kinds) ? metadata.included_service_kinds.filter((item: unknown): item is string => typeof item === 'string') : [],
        launchAnnual: launch ? Number(launch.price) : null,
        standard,
        pricingStage: rows.some((row) => row.active && row.metadata?.pricing_stage === 'launch')
          ? 'launch'
          : rows.some((row) => row.active && row.metadata?.pricing_stage === 'standard') ? 'standard' : 'mixed',
      };
    });
    return NextResponse.json({ plans }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('Managed catalogue admin lookup failed', error);
    return NextResponse.json({ error: 'Unable to load managed plan definitions.' }, { status: 500 });
  }
}

const updateSchema = z.object({
  planKey: z.enum(planKeys),
  name: z.string().trim().min(2).max(100),
  tagline: z.string().trim().max(300),
  features: z.array(z.string().trim().min(1).max(180)).min(1).max(20),
  includedServiceKinds: z.array(z.enum(['email_setup','website_business_audit','ga4_setup','search_console_setup','availability_monitoring','backup_weekly','backup_daily'])).max(7),
  launchAnnual: z.number().finite().int().min(1).max(100000000),
  standard: z.object({
    monthly: z.number().finite().int().min(1).max(100000000),
    quarterly: z.number().finite().int().min(1).max(100000000),
    yearly: z.number().finite().int().min(1).max(100000000),
  }).strict(),
}).strict();

export async function PATCH(request: Request) {
  if (!(await verifyAdmin())) return NextResponse.json({ error: 'Admin only.' }, { status: 403 });
  const parsed = updateSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'Check the plan name, description, features and prices.' }, { status: 400 });
  try {
    const admin = createAdminSupabaseClient();
    const { error } = await admin.rpc('admin_update_managed_plan_catalogue', {
      p_plan_key: parsed.data.planKey,
      p_public_name: parsed.data.name,
      p_tagline: parsed.data.tagline,
      p_features: parsed.data.features,
      p_launch_annual: parsed.data.launchAnnual,
      p_standard_prices: parsed.data.standard,
      p_included_service_kinds: parsed.data.includedServiceKinds,
    });
    if (error) {
      if (error.message.includes('MANAGED_PLAN_CATALOGUE_INCOMPLETE')) {
        return NextResponse.json({ error: 'The complete pricing schedule must be configured before editing this plan.' }, { status: 409 });
      }
      throw error;
    }
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Managed catalogue admin update failed', error);
    return NextResponse.json({ error: 'Unable to save this managed plan.' }, { status: 500 });
  }
}


const stageSchema = z.object({ pricingStage: z.enum(['launch', 'standard']) }).strict();

export async function POST(request: Request) {
  if (!(await verifyAdmin())) return NextResponse.json({ error: 'Admin only.' }, { status: 403 });
  const parsed = stageSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'Choose launch or standard pricing.' }, { status: 400 });
  try {
    const admin = createAdminSupabaseClient();
    const { error } = await admin.rpc('set_managed_plan_pricing_stage', { p_stage: parsed.data.pricingStage });
    if (error) {
      if (error.message.includes('MANAGED_PLAN_CATALOGUE_INCOMPLETE')) {
        return NextResponse.json({ error: 'Both managed plans must have complete pricing before changing the public pricing stage.' }, { status: 409 });
      }
      throw error;
    }
    return NextResponse.json({ success: true, pricingStage: parsed.data.pricingStage });
  } catch (error) {
    console.error('Managed plan pricing stage update failed', error);
    return NextResponse.json({ error: 'Unable to change the public managed-plan pricing stage.' }, { status: 500 });
  }
}

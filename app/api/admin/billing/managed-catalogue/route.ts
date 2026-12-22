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
        launchAnnual: launch ? Number(launch.price) : null,
        standard,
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
    const { data: rows, error: lookupError } = await admin.from('billing_products')
      .select('id,metadata,interval')
      .eq('product_type', 'managed_service')
      .eq('billing_mode', 'subscription')
      .eq('metadata->>plan_key', parsed.data.planKey);
    if (lookupError) throw lookupError;
    if (!rows?.length) return NextResponse.json({ error: 'This managed plan is not configured.' }, { status: 404 });

    const expected = ['launch:yearly', 'standard:monthly', 'standard:quarterly', 'standard:yearly'];
    const found = new Set(rows.map((row) => `${String(row.metadata?.pricing_stage)}:${String(row.interval)}`));
    if (expected.some((key) => !found.has(key))) {
      return NextResponse.json({ error: 'The complete pricing schedule must be configured before editing this plan.' }, { status: 409 });
    }

    for (const row of rows) {
      const metadata = row.metadata && typeof row.metadata === 'object' ? row.metadata as Record<string, unknown> : {};
      const stage = String(metadata.pricing_stage);
      const price = stage === 'launch'
        ? parsed.data.launchAnnual
        : parsed.data.standard[row.interval as keyof typeof parsed.data.standard];
      if (typeof price !== 'number') continue;
      const { error } = await admin.from('billing_products').update({
        name: parsed.data.name,
        price,
        metadata: {
          ...metadata,
          public_name: parsed.data.name,
          tagline: parsed.data.tagline,
          features: parsed.data.features,
        },
        updated_at: new Date().toISOString(),
      }).eq('id', row.id);
      if (error) throw error;
    }
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Managed catalogue admin update failed', error);
    return NextResponse.json({ error: 'Unable to save this managed plan.' }, { status: 500 });
  }
}

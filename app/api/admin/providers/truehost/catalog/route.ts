import { NextResponse } from 'next/server';
import { z } from 'zod';
import { verifyAdmin } from '@/lib/supabase-server';
import { createAdminSupabaseClient } from '@/lib/supabase-admin';
import { fetchTruehostPackages, getTruehostWhmConfig } from '@/lib/providers/truehost-whm';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const mappingSchema = z.object({
  productId: z.string().uuid(),
  packageName: z.string().trim().min(1).max(255),
}).strict();

export async function GET() {
  if (!(await verifyAdmin())) return NextResponse.json({ error: 'Admin only.' }, { status: 403 });
  const config = getTruehostWhmConfig();
  if (!config) return NextResponse.json({ error: 'Truehost WHM connection is not configured.' }, { status: 503 });

  try {
    const [packages, productsResult] = await Promise.all([
      fetchTruehostPackages(config),
      createAdminSupabaseClient().from('billing_products')
        .select('id,name,description,price,currency,active,metadata')
        .eq('product_type', 'hosting')
        .order('price', { ascending: true }),
    ]);
    if (productsResult.error) throw productsResult.error;
    const products = (productsResult.data ?? []).map((product) => {
      const metadata = product.metadata && typeof product.metadata === 'object' && !Array.isArray(product.metadata)
        ? product.metadata as Record<string, unknown>
        : {};
      const providerPlans = metadata.providerPlans && typeof metadata.providerPlans === 'object' && !Array.isArray(metadata.providerPlans)
        ? metadata.providerPlans as Record<string, unknown>
        : {};
      return { ...product, truehostPackage: typeof providerPlans.truehost === 'string' ? providerPlans.truehost : null };
    });
    return NextResponse.json({ provider: 'truehost', packages, products }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('Truehost hosting catalogue load failed:', error);
    return NextResponse.json({ error: 'Unable to load Truehost packages and HostSuite hosting products.' }, { status: 502 });
  }
}

export async function PATCH(request: Request) {
  if (!(await verifyAdmin())) return NextResponse.json({ error: 'Admin only.' }, { status: 403 });
  const parsed = mappingSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'A valid hosting product and WHM package are required.' }, { status: 400 });

  const config = getTruehostWhmConfig();
  if (!config) return NextResponse.json({ error: 'Truehost WHM connection is not configured.' }, { status: 503 });

  try {
    const packages = await fetchTruehostPackages(config);
    if (!packages.includes(parsed.data.packageName)) {
      return NextResponse.json({ error: 'That package is not present in the connected Truehost WHM account.' }, { status: 409 });
    }

    const admin = createAdminSupabaseClient();
    const { data: product, error: productError } = await admin.from('billing_products')
      .select('id,metadata')
      .eq('id', parsed.data.productId)
      .eq('product_type', 'hosting')
      .maybeSingle();
    if (productError) throw productError;
    if (!product) return NextResponse.json({ error: 'Hosting product not found.' }, { status: 404 });

    const metadata = product.metadata && typeof product.metadata === 'object' && !Array.isArray(product.metadata)
      ? product.metadata as Record<string, unknown>
      : {};
    const providerPlans = metadata.providerPlans && typeof metadata.providerPlans === 'object' && !Array.isArray(metadata.providerPlans)
      ? metadata.providerPlans as Record<string, unknown>
      : {};
    const nextMetadata = {
      ...metadata,
      hostingProvider: 'truehost',
      providerPlans: { ...providerPlans, truehost: parsed.data.packageName },
    };
    const { error: updateError } = await admin.from('billing_products')
      .update({ metadata: nextMetadata, updated_at: new Date().toISOString() })
      .eq('id', parsed.data.productId)
      .eq('product_type', 'hosting');
    if (updateError) throw updateError;
    return NextResponse.json({ success: true, productId: parsed.data.productId, packageName: parsed.data.packageName });
  } catch (error) {
    console.error('Truehost hosting package mapping failed:', error);
    return NextResponse.json({ error: 'Unable to save the Truehost package mapping.' }, { status: 502 });
  }
}

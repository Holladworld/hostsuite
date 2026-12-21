import { NextResponse } from 'next/server';
import { verifyAdmin } from '@/lib/supabase-server';
import { getWhoGoHostTldPricingCatalogue } from '@/lib/providers/whogohost';

export const dynamic = 'force-dynamic';

export async function GET() {
  if (!(await verifyAdmin())) return NextResponse.json({ error: 'Admin only.' }, { status: 403 });
  const result = await getWhoGoHostTldPricingCatalogue();
  if (!result.ok) {
    return NextResponse.json({
      supplier: 'whogohost',
      status: 'unverified',
      tlds: [],
      message: result.message,
    }, { status: 502, headers: { 'Cache-Control': 'no-store' } });
  }
  return NextResponse.json({
    supplier: 'whogohost',
    status: 'live_verified',
    count: result.data.rows.length,
    tlds: result.data.rows.map((row) => row.tld),
    message: 'Extensions with NGN operation pricing returned by the supplier price list. Checkout still revalidates the live supplier quote.',
  }, { headers: { 'Cache-Control': 'no-store' } });
}

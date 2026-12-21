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
    status: 'inventory_received',
    count: result.data.rows.length,
    tlds: result.data.rows.map((row) => row.tld),
    message: 'Extensions returned by the supplier inventory. Registration, renewal and transfer prices are verified separately during catalogue sync.',
  }, { headers: { 'Cache-Control': 'no-store' } });
}

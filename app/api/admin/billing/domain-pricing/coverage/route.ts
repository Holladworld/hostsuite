import { NextResponse } from 'next/server';
import { verifyAdmin } from '@/lib/supabase-server';
import { getWhoGoHostAvailableTlds } from '@/lib/providers/whogohost';

export const dynamic = 'force-dynamic';

export async function GET() {
  if (!(await verifyAdmin())) return NextResponse.json({ error: 'Admin only.' }, { status: 403 });
  const result = await getWhoGoHostAvailableTlds();
  if (!result.ok) {
    return NextResponse.json({
      supplier: 'whogohost',
      status: 'unverified',
      count: 0,
      tlds: [],
      message: result.message,
    }, { status: 502, headers: { 'Cache-Control': 'no-store' } });
  }
  return NextResponse.json({
    supplier: 'whogohost',
    status: 'inventory_received',
    count: result.data.rawCount,
    tlds: result.data.tlds,
    message: 'Complete extension inventory returned by the supplier. This is inventory only; registration, renewal and transfer prices remain independently verified during catalogue sync.',
  }, { headers: { 'Cache-Control': 'no-store' } });
}

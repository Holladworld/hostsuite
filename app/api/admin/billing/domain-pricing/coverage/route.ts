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
      tlds: [],
      message: result.message,
    }, { status: 502, headers: { 'Cache-Control': 'no-store' } });
  }
  return NextResponse.json({
    supplier: 'whogohost',
    status: 'live_verified',
    count: result.data.tlds.length,
    tlds: result.data.tlds,
    message: 'TLD inventory returned by the reseller API. Pricing and checkout still require separate verification for each extension.',
  }, { headers: { 'Cache-Control': 'no-store' } });
}

import { NextResponse } from 'next/server';
import { verifyAdmin } from '@/lib/supabase-server';
import { probeWhoGoHostBulkPricing } from '@/lib/providers/whogohost';

export const dynamic = 'force-dynamic';

export async function GET() {
  if (!(await verifyAdmin())) return NextResponse.json({ error: 'Admin only.' }, { status: 403 });
  const result = await probeWhoGoHostBulkPricing();
  if (!result.ok) {
    return NextResponse.json({
      success: false,
      supplier: 'whogohost',
      message: result.message,
      note: 'No catalogue prices were changed.',
    }, { status: 502, headers: { 'Cache-Control': 'no-store' } });
  }
  return NextResponse.json({
    success: true,
    supplier: 'whogohost',
    ...result.data,
    note: 'Read-only response inspection. No prices were changed or verified.',
  }, { headers: { 'Cache-Control': 'no-store' } });
}

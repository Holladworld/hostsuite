import { NextResponse } from 'next/server';
import { verifyAdmin } from '@/lib/supabase-server';
import { fetchTruehostPackages, getTruehostWhmConfig } from '@/lib/providers/truehost-whm';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  if (!(await verifyAdmin())) return NextResponse.json({ error: 'Admin only.' }, { status: 403 });
  const config = getTruehostWhmConfig();
  if (!config) return NextResponse.json({ error: 'Truehost WHM connection is not configured.' }, { status: 503 });
  try {
    const packages = await fetchTruehostPackages(config);
    return NextResponse.json({ provider: 'truehost', packages }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unable to read Truehost hosting packages.';
    console.error('Truehost package catalogue lookup failed:', message);
    return NextResponse.json({ error: message }, { status: 502, headers: { 'Cache-Control': 'no-store' } });
  }
}

import { NextResponse } from 'next/server';
import { verifyAdmin } from '@/lib/supabase-server';
import {
  fetchTruehostAccountSummary,
  getTruehostWhmConfig,
} from '@/lib/providers/truehost-whm';

export const dynamic = 'force-dynamic';

export async function GET() {
  if (!(await verifyAdmin())) {
    return NextResponse.json({ error: 'Admin only.' }, { status: 403 });
  }

  const config = getTruehostWhmConfig();
  if (!config) {
    return NextResponse.json({
      connected: false,
      provider: 'truehost',
      error: 'Truehost WHM connection details are incomplete. Configure the WHM hostname and reseller username; keep the API token in Worker Secrets.',
      missing: [
        ...(!process.env.TRUEHOST_WHM_HOST?.trim() ? ['TRUEHOST_WHM_HOST'] : []),
        ...(!process.env.TRUEHOST_WHM_USERNAME?.trim() ? ['TRUEHOST_WHM_USERNAME'] : []),
        ...(!process.env.TRUEHOST_WHM_API_TOKEN?.trim() ? ['TRUEHOST_WHM_API_TOKEN'] : []),
      ],
    }, { status: 503 });
  }

  try {
    const account = await fetchTruehostAccountSummary(config);
    return NextResponse.json({
      connected: true,
      provider: 'truehost',
      checkedAt: new Date().toISOString(),
      account,
    }, {
      headers: { 'Cache-Control': 'no-store' },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unable to verify the Truehost WHM connection.';
    console.error('Truehost WHM connection check failed:', message);
    return NextResponse.json({
      connected: false,
      provider: 'truehost',
      error: message,
    }, { status: 502, headers: { 'Cache-Control': 'no-store' } });
  }
}

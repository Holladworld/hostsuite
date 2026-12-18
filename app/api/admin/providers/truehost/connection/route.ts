import { getCloudflareContext } from '@opennextjs/cloudflare';
import { NextResponse } from 'next/server';
import { verifyAdmin } from '@/lib/supabase-server';
import {
  fetchTruehostPackages,
  getTruehostWhmConfig,
} from '@/lib/providers/truehost-whm';

export const dynamic = 'force-dynamic';

export async function GET() {
  if (!(await verifyAdmin())) {
    return NextResponse.json({ error: 'Admin only.' }, { status: 403 });
  }

  // Cloudflare Worker runtime variables/secrets are available on the
  // OpenNext context env object. Keep process.env as a fallback for local
  // Node/OpenNext development and merge without ever returning secret values.
  const workerEnv = getCloudflareContext().env as unknown as Record<string, string | undefined>;
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    TRUEHOST_WHM_HOST: workerEnv.TRUEHOST_WHM_HOST ?? process.env.TRUEHOST_WHM_HOST,
    TRUEHOST_WHM_USERNAME: workerEnv.TRUEHOST_WHM_USERNAME ?? process.env.TRUEHOST_WHM_USERNAME,
    TRUEHOST_WHM_API_TOKEN: workerEnv.TRUEHOST_WHM_API_TOKEN ?? process.env.TRUEHOST_WHM_API_TOKEN,
  };

  const config = getTruehostWhmConfig(env);
  if (!config) {
    return NextResponse.json({
      connected: false,
      provider: 'truehost',
      error: 'Truehost WHM connection details are incomplete. Configure the WHM hostname and reseller username; keep the API token in Worker Secrets.',
      missing: [
        ...(!env.TRUEHOST_WHM_HOST?.trim() ? ['TRUEHOST_WHM_HOST'] : []),
        ...(!env.TRUEHOST_WHM_USERNAME?.trim() ? ['TRUEHOST_WHM_USERNAME'] : []),
        ...(!env.TRUEHOST_WHM_API_TOKEN?.trim() ? ['TRUEHOST_WHM_API_TOKEN'] : []),
      ],
    }, { status: 503 });
  }

  try {
    // A reseller connection should be verified with the WHM capability
    // HostSuite actually needs first: reading the reseller's package list.
    // accountsummary is for cPanel accounts and is not a reliable test of
    // whether a reseller API token can manage hosting packages.
    const packages = await fetchTruehostPackages(config);
    return NextResponse.json({
      connected: true,
      provider: 'truehost',
      checkedAt: new Date().toISOString(),
      packageCount: packages.length,
      packages,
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

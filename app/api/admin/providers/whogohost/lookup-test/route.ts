import { getCloudflareContext } from '@opennextjs/cloudflare';
import { NextResponse } from 'next/server';
import { verifyAdmin } from '@/lib/supabase-server';
import { probeWhoGoHostAvailabilityLookup } from '@/lib/providers/whogohost';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  if (!(await verifyAdmin())) {
    return NextResponse.json({ error: 'Admin only.' }, { status: 403 });
  }

  let domain = '';
  try {
    const body = await request.json() as { domain?: unknown };
    domain = typeof body.domain === 'string' ? body.domain.trim().toLowerCase() : '';
  } catch {
    return NextResponse.json({ error: 'Send a JSON body containing a domain.' }, { status: 400 });
  }

  if (
    domain.length > 253 ||
    !/^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\\.)+[a-z]{2,63}$/.test(domain)
  ) {
    return NextResponse.json({ error: 'Enter a valid domain, for example example.com.' }, { status: 400 });
  }

  try {
    const workerEnv = getCloudflareContext().env as unknown as Record<string, string | undefined>;
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      WHOGOHOST_API_EMAIL: workerEnv.WHOGOHOST_API_EMAIL ?? process.env.WHOGOHOST_API_EMAIL,
      WHOGOHOST_API_KEY: workerEnv.WHOGOHOST_API_KEY ?? process.env.WHOGOHOST_API_KEY,
      WHOGOHOST_API_BASE_URL: workerEnv.WHOGOHOST_API_BASE_URL ?? process.env.WHOGOHOST_API_BASE_URL,
    };
    const result = await probeWhoGoHostAvailabilityLookup(domain, env);
    return NextResponse.json({
      provider: 'whogohost',
      endpointTested: 'POST /domains/lookup',
      domain,
      ...result,
      note: 'Diagnostic only. No domain was registered, renewed, transferred, or charged.',
    }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'WhoGoHost lookup probe failed.';
    console.error('WhoGoHost availability lookup probe failed:', message);
    return NextResponse.json({
      provider: 'whogohost',
      domain,
      error: message.slice(0, 240),
      note: 'No domain mutation or charge was attempted.',
    }, { status: 502, headers: { 'Cache-Control': 'no-store' } });
  }
}

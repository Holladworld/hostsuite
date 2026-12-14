import { createHmac } from 'node:crypto';
import { getCloudflareContext } from '@opennextjs/cloudflare';
import { NextRequest, NextResponse } from 'next/server';
import { verifyAdmin } from '@/lib/supabase-server';

export const dynamic = 'force-dynamic';

type Env = Record<string, string | undefined>;

function safePreview(value: unknown): unknown {
  if (Array.isArray(value)) return value.slice(0, 5).map(safePreview);
  if (!value || typeof value !== 'object') return value;
  const input = value as Record<string, unknown>;
  const output: Record<string, unknown> = {};
  // Only expose fields useful for understanding the lookup response. Never
  // return the provider's full payload, account data, credentials, or contacts.
  for (const key of ['available', 'isAvailable', 'status', 'result', 'success', 'message', 'error', 'code', 'domain', 'price', 'currency', 'premium']) {
    if (key in input) {
      const item = input[key];
      output[key] = typeof item === 'string' ? item.slice(0, 240) : safePreview(item);
    }
  }
  if (input.data && typeof input.data === 'object') output.data = safePreview(input.data);
  if (input.result && typeof input.result === 'object') output.result = safePreview(input.result);
  output.responseKeys = Object.keys(input).slice(0, 40);
  return output;
}

export async function POST(request: NextRequest) {
  if (!(await verifyAdmin())) {
    return NextResponse.json({ error: 'Admin only.' }, { status: 403 });
  }

  let body: { domain?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Send a JSON body containing a domain, for example {"domain":"example.com"}.' }, { status: 400 });
  }

  const domain = typeof body.domain === 'string' ? body.domain.trim().toLowerCase() : '';
  if (!/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(domain)) {
    return NextResponse.json({ error: 'Enter a valid domain name such as example.com.' }, { status: 400 });
  }

  const workerEnv = getCloudflareContext().env as unknown as Env;
  const email = (workerEnv.WHOGOHOST_API_EMAIL ?? process.env.WHOGOHOST_API_EMAIL)?.trim();
  const key = (workerEnv.WHOGOHOST_API_KEY ?? process.env.WHOGOHOST_API_KEY)?.trim();
  const base = (workerEnv.WHOGOHOST_API_BASE_URL ?? process.env.WHOGOHOST_API_BASE_URL ??
    'https://www.whogohost.com/host/modules/addons/DomainsReseller/api/index.php').replace(/\/$/, '');

  if (!email || !key) {
    return NextResponse.json({ configured: false, error: 'WhoGoHost API email or API key is missing from the Worker runtime environment.' }, { status: 503 });
  }

  const [label, ...tldParts] = domain.split('.');
  const tld = tldParts.join('.');
  const hour = new Date().toISOString().slice(2, 13).replace('T', ' ');
  const token = Buffer.from(createHmac('sha256', key).update(`${email}:${hour}`).digest('hex')).toString('base64');
  const params = new URLSearchParams();
  params.set('searchTerm', label);
  params.append('tldsToInclude[]', tld);

  try {
    const response = await fetch(`${base}/domains/lookup`, {
      method: 'POST',
      headers: {
        username: email,
        token,
        'content-type': 'application/x-www-form-urlencoded',
        accept: 'application/json',
      },
      body: params.toString(),
      cache: 'no-store',
      redirect: 'manual',
      signal: AbortSignal.timeout(15000),
    });

    const raw = await response.text();
    let parsed: unknown = null;
    let validJson = false;
    try {
      parsed = raw ? JSON.parse(raw) : null;
      validJson = parsed !== null;
    } catch {
      // Return only a short text sample; never echo request headers or secrets.
    }

    return NextResponse.json({
      configured: true,
      provider: 'whogohost',
      operation: 'POST /domains/lookup',
      domain,
      httpStatus: response.status,
      redirected: response.status >= 300 && response.status < 400,
      json: validJson,
      response: validJson ? safePreview(parsed) : raw.slice(0, 500),
      checkedAt: new Date().toISOString(),
      note: 'Diagnostic only. This endpoint does not register, renew, transfer, or charge for a domain.',
    }, { status: 200, headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'WhoGoHost lookup request failed.';
    console.error('WhoGoHost lookup diagnostic failed:', message);
    return NextResponse.json({
      configured: true,
      provider: 'whogohost',
      operation: 'POST /domains/lookup',
      domain,
      error: message.slice(0, 240),
      checkedAt: new Date().toISOString(),
      note: 'Diagnostic only. No domain order was placed.',
    }, { status: 502, headers: { 'Cache-Control': 'no-store' } });
  }
}

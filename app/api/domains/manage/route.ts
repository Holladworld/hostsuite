import { NextResponse } from 'next/server';
import { getVerifiedUser } from '@/lib/supabase-auth';
import { createAdminSupabaseClient } from '@/lib/supabase-admin';
import { getProviderByName } from '@/lib/providers';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Action = 'nameservers' | 'epp' | 'lock';

async function getAuthenticatedUser(request: Request) {
  const authenticated = await getVerifiedUser(request);
  return authenticated?.user ?? null;
}

async function getDomainInstance(id: string, userId: string) {
  const admin = createAdminSupabaseClient();
  const { data, error } = await admin.from('service_instances').select('*').eq('id', id).eq('user_id', userId).eq('service_type', 'domain').maybeSingle();
  if (error) throw new Error('Unable to load domain service.');
  return data;
}

function providerStatus(result: { ok: boolean; code?: string; message?: string }) {
  if (result.ok) return 200;
  if (result.code === 'NOT_CONFIGURED') return 503;
  if (result.code === 'NOT_SUPPORTED') return 501;
  return 502;
}

export async function GET(request: Request) {
  const user = await getAuthenticatedUser(request);
  if (!user) return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });
  const { searchParams } = new URL(request.url);
  const id = searchParams.get('serviceId');
  const action = searchParams.get('action') as Action | null;
  if (!id || !action || !['nameservers', 'epp', 'lock'].includes(action)) return NextResponse.json({ error: 'A valid serviceId and action are required.' }, { status: 400 });

  try {
    const instance = await getDomainInstance(id, user.id);
    if (!instance) return NextResponse.json({ error: 'Domain service not found.' }, { status: 404 });
    const configuration = (instance.configuration ?? {}) as Record<string, unknown>;
    const domain = typeof configuration.domain === 'string' && configuration.domain.trim() ? configuration.domain.trim().toLowerCase() : instance.service_name;
    const provider = getProviderByName(instance.provider);
    const result = action === 'nameservers'
      ? await provider.getDomainNameservers(domain)
      : action === 'epp'
        ? await provider.getDomainEppCode(domain)
        : await provider.getDomainLock(domain);
    if (!result.ok) {
      console.error('Domain settings lookup failed:', { serviceId: id, action, code: result.code, message: result.message });
      return NextResponse.json({ error: result.code === 'NOT_SUPPORTED' ? 'This domain setting is not available yet.' : 'We could not load your domain settings. Please try again.' }, { status: providerStatus(result) });
    }
    return NextResponse.json({ domain, action, ...result.data }, { status: 200 });
  } catch (error) {
    console.error('Domain management GET failed:', error);
    return NextResponse.json({ error: 'We could not load your domain settings. Please try again.' }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const user = await getAuthenticatedUser(request);
  if (!user) return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });
  let body: { serviceId?: string; action?: Action; nameservers?: string[]; locked?: boolean };
  try { body = await request.json(); } catch { return NextResponse.json({ error: 'Invalid JSON body.' }, { status: 400 }); }
  if (!body.serviceId || !body.action || !['nameservers', 'lock'].includes(body.action)) return NextResponse.json({ error: 'A valid serviceId and writable action are required.' }, { status: 400 });

  try {
    const instance = await getDomainInstance(body.serviceId, user.id);
    if (!instance) return NextResponse.json({ error: 'Domain service not found.' }, { status: 404 });
    const configuration = (instance.configuration ?? {}) as Record<string, unknown>;
    const domain = typeof configuration.domain === 'string' && configuration.domain.trim() ? configuration.domain.trim().toLowerCase() : instance.service_name;
    const provider = getProviderByName(instance.provider);
    const result = body.action === 'nameservers'
      ? await provider.updateDomainNameservers(domain, Array.isArray(body.nameservers) ? body.nameservers.map((value) => value.trim()).filter(Boolean) : [])
      : await provider.updateDomainLock(domain, body.locked === true);
    if (!result.ok) {
      console.error('Domain settings update failed:', { serviceId: body.serviceId, action: body.action, code: result.code, message: result.message });
      return NextResponse.json({ error: result.code === 'NOT_SUPPORTED' ? 'This domain setting is not available yet.' : 'We could not update your domain settings. Please try again.' }, { status: providerStatus(result) });
    }
    return NextResponse.json({ domain, action: body.action, ...result.data }, { status: 200 });
  } catch (error) {
    console.error('Domain management POST failed:', error);
    return NextResponse.json({ error: 'We could not update your domain settings. Please try again.' }, { status: 500 });
  }
}

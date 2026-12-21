import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getVerifiedUser } from '@/lib/supabase-auth';
import { createAdminSupabaseClient } from '@/lib/supabase-admin';
import { getProviderByName } from '@/lib/providers';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const bodySchema = z.object({ serviceId: z.string().uuid() }).strict();

export async function POST(request: Request) {
  const authenticated = await getVerifiedUser(request);
  const user = authenticated?.user;
  if (!user) return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });

  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'A valid hosting service is required.' }, { status: 400 });

  try {
    const admin = createAdminSupabaseClient();
    const { data: service, error } = await admin.from('service_instances')
      .select('id,user_id,service_type,status,provider,provider_resource_id,control_panel_url')
      .eq('id', parsed.data.serviceId)
      .eq('user_id', user.id)
      .eq('service_type', 'hosting')
      .maybeSingle();
    if (error) throw error;
    if (!service) return NextResponse.json({ error: 'Hosting service not found.' }, { status: 404 });
    if (service.status !== 'active' || !service.provider_resource_id || !service.provider) {
      return NextResponse.json({ error: 'This hosting service is not ready for control-panel access.' }, { status: 409 });
    }

    if (service.provider === 'manual') {
      const savedUrl = service.control_panel_url;
      if (!savedUrl) return NextResponse.json({ error: 'This hosting service does not have a control-panel link yet.' }, { status: 409 });
      const parsedUrl = new URL(savedUrl);
      if (parsedUrl.protocol !== 'https:') return NextResponse.json({ error: 'This hosting control-panel link is invalid.' }, { status: 409 });
      return NextResponse.json({ url: parsedUrl.toString() }, { headers: { 'Cache-Control': 'no-store' } });
    }

    const provider = getProviderByName(service.provider);
    const result = await provider.getControlPanelUrl(service.provider_resource_id);
    if (!result.ok) {
      console.error('Hosting control-panel request failed:', { serviceId: service.id, code: result.code, message: result.message });
      const status = result.code === 'NOT_CONFIGURED' ? 503 : result.code === 'NOT_SUPPORTED' ? 501 : 502;
      return NextResponse.json({ error: 'We could not open your hosting control panel. Please try again.' }, { status });
    }
    return NextResponse.json({ url: result.data.url }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('Hosting control-panel session creation failed:', error);
    return NextResponse.json({ error: 'We could not open the hosting control panel. Please try again.' }, { status: 502, headers: { 'Cache-Control': 'no-store' } });
  }
}

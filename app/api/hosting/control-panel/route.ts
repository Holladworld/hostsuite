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

      // When Vobels has manually sourced the account from Truehost, request a
      // fresh short-lived WHM SSO session at click time. Never persist its token.
      const { data: supplier } = await admin.from('hosting_supplier_records')
        .select('supplier_name').eq('service_instance_id', service.id).maybeSingle();
      if (supplier?.supplier_name?.trim().toLowerCase().includes('truehost')) {
        const ssoProvider = getProviderByName('truehost');
        const session = await ssoProvider.getControlPanelUrl(service.provider_resource_id);
        if (session.ok) {
          return NextResponse.json({ url: session.data.url }, { headers: { 'Cache-Control': 'no-store' } });
        }
        console.warn('Fresh cPanel SSO unavailable; using the saved secure URL fallback.', {
          serviceId: service.id, code: session.code,
        });
      }

      try {
        const parsedUrl = new URL(savedUrl);
        if (parsedUrl.protocol !== 'https:' || parsedUrl.username || parsedUrl.password
          || !['', '443', '2083'].includes(parsedUrl.port)
          || /\/cpsess\d+(?:\/|$)/i.test(parsedUrl.pathname)) throw new Error('Invalid cPanel URL');
        return NextResponse.json({ url: parsedUrl.toString() }, { headers: { 'Cache-Control': 'no-store' } });
      } catch {
        return NextResponse.json({ error: 'This hosting control-panel link is invalid.' }, { status: 409 });
      }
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

import { NextResponse } from 'next/server';
import { z } from 'zod';
import { verifyAdmin } from '@/lib/supabase-server';
import { createAdminSupabaseClient } from '@/lib/supabase-admin';

export const dynamic = 'force-dynamic';

const fulfilSchema = z.object({
  serviceId: z.string().uuid(),
  supplier: z.string().trim().min(2).max(120),
  accountReference: z.string().trim().max(160).optional(),
  username: z.string().trim().min(2).max(32).regex(/^[a-zA-Z0-9_]+$/),
  controlPanelUrl: z.string().url().max(500),
  renewalDueAt: z.string().datetime().optional(),
}).strict();

function validControlPanelUrl(value: string) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password
      && (url.port === '2083' || url.port === '' )
      && url.hostname.length <= 253;
  } catch { return false; }
}

export async function GET() {
  if (!(await verifyAdmin())) return NextResponse.json({ error: 'Admin only.' }, { status: 403 });
  try {
    const admin = createAdminSupabaseClient();
    const { data, error } = await admin.from('service_instances')
      .select('id,user_id,order_id,service_name,status,configuration,provider,created_at,paid_at')
      .eq('service_type', 'hosting')
      .in('status', ['paid','provisioning_failed'])
      .order('paid_at', { ascending: true })
      .limit(100);
    if (error) throw error;
    return NextResponse.json({ services: (data ?? []).map((service) => {
      const configuration = service.configuration && typeof service.configuration === 'object'
        ? service.configuration as Record<string, unknown> : {};
      return {
        id: service.id,
        userId: service.user_id,
        orderId: service.order_id,
        name: service.service_name,
        status: service.status,
        domain: typeof configuration.domain === 'string' ? configuration.domain : '',
        createdAt: service.created_at,
        paidAt: service.paid_at,
      };
    }) }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('Manual hosting fulfilment queue could not load:', error);
    return NextResponse.json({ error: 'Unable to load hosting orders for fulfilment.' }, { status: 500 });
  }
}

export async function POST(request: Request) {
  if (!(await verifyAdmin())) return NextResponse.json({ error: 'Admin only.' }, { status: 403 });
  const parsed = fulfilSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success || !validControlPanelUrl(parsed.data?.controlPanelUrl ?? '')) {
    return NextResponse.json({ error: 'Check the hosting account details and secure cPanel URL.' }, { status: 400 });
  }

  try {
    const admin = createAdminSupabaseClient();
    const { data: service, error: serviceError } = await admin.from('service_instances')
      .select('id,user_id,order_id,service_type,status,configuration')
      .eq('id', parsed.data.serviceId).maybeSingle();
    if (serviceError) throw serviceError;
    if (!service || service.service_type !== 'hosting') return NextResponse.json({ error: 'Hosting order not found.' }, { status: 404 });
    if (!['paid','provisioning_failed'].includes(service.status)) {
      return NextResponse.json({ error: 'This order is not ready for manual fulfilment. Check its provisioning status first.' }, { status: 409 });
    }
    const { data: order, error: orderError } = await admin.from('billing_orders')
      .select('id,status,user_id').eq('id', service.order_id).maybeSingle();
    if (orderError) throw orderError;
    if (!order || order.status !== 'paid' || order.user_id !== service.user_id) {
      return NextResponse.json({ error: 'Only verified paid hosting orders can be fulfilled.' }, { status: 409 });
    }

    const config = service.configuration && typeof service.configuration === 'object'
      ? service.configuration as Record<string, unknown> : {};
    const nextConfig = {
      ...config,
      fulfilment: {
        mode: 'manual',
        supplier: parsed.data.supplier,
        ...(parsed.data.accountReference ? { accountReference: parsed.data.accountReference } : {}),
        completedAt: new Date().toISOString(),
      },
    };
    const now = new Date().toISOString();
    const update = await admin.from('service_instances').update({
      status: 'active',
      provider: 'manual',
      provider_resource_id: parsed.data.username,
      provider_status: 'active',
      control_panel_url: parsed.data.controlPanelUrl,
      configuration: nextConfig,
      last_error: null,
      provisioned_at: now,
      ...(parsed.data.renewalDueAt ? { renewal_due_at: parsed.data.renewalDueAt, expires_at: parsed.data.renewalDueAt, renewal_status: 'scheduled' } : {}),
    }).eq('id', service.id).in('status', ['paid','provisioning_failed']).select('id').maybeSingle();
    if (update.error) throw update.error;
    if (!update.data) return NextResponse.json({ error: 'This order changed while it was being fulfilled. Refresh and try again.' }, { status: 409 });
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Manual hosting fulfilment failed:', error);
    return NextResponse.json({ error: 'Unable to save the hosting account. Please check the details and try again.' }, { status: 500 });
  }
}

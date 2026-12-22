import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getVerifiedUser } from '@/lib/supabase-auth';
import { createAdminSupabaseClient } from '@/lib/supabase-admin';
import { updateUptimeRobotCustomerEmailAlerts } from '@/lib/providers/uptimerobot';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const schema = z.object({
  serviceInstanceId: z.string().uuid(),
  emailEnabled: z.boolean(),
  dashboardEnabled: z.boolean(),
}).strict();

export async function PATCH(request: Request) {
  const authenticated = await getVerifiedUser(request);
  const user = authenticated?.user;
  if (!user) return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });

  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'Choose valid monitoring notification preferences.' }, { status: 400 });

  try {
    const admin = createAdminSupabaseClient();
    const now = new Date().toISOString();
    const { data: instance, error: instanceError } = await admin.from('service_instances')
      .select('id,user_id,product_id,provider_resource_id,expires_at,status,service_type')
      .eq('id', parsed.data.serviceInstanceId)
      .eq('user_id', user.id)
      .eq('service_type', 'other')
      .eq('status', 'active')
      .gt('expires_at', now)
      .maybeSingle();
    if (instanceError) throw instanceError;
    if (!instance?.provider_resource_id) return NextResponse.json({ error: 'No active monitoring service was found.' }, { status: 404 });

    const { data: product, error: productError } = await admin.from('billing_products')
      .select('metadata').eq('id', instance.product_id).maybeSingle();
    if (productError) throw productError;
    const metadata = product?.metadata && typeof product.metadata === 'object' && !Array.isArray(product.metadata)
      ? product.metadata as Record<string, unknown> : {};
    if (metadata.service_kind !== 'availability_monitoring') {
      return NextResponse.json({ error: 'This service does not include website monitoring.' }, { status: 404 });
    }

    const { data: authUser, error: authUserError } = await admin.auth.admin.getUserById(user.id);
    if (authUserError) throw authUserError;
    const customerEmail = authUser.user?.email;
    if (!customerEmail) return NextResponse.json({ error: 'Your account does not have a notification email address.' }, { status: 409 });

    await updateUptimeRobotCustomerEmailAlerts(
      String(instance.provider_resource_id),
      customerEmail,
      parsed.data.emailEnabled
    );

    const { data: preferences, error: preferenceError } = await admin.from('monitoring_notification_preferences')
      .upsert({
        service_instance_id: instance.id,
        user_id: user.id,
        email_enabled: parsed.data.emailEnabled,
        dashboard_enabled: parsed.data.dashboardEnabled,
        updated_at: now,
      }, { onConflict: 'service_instance_id' })
      .select('email_enabled,dashboard_enabled')
      .single();
    if (preferenceError) throw preferenceError;

    return NextResponse.json({
      success: true,
      preferences: {
        emailEnabled: preferences.email_enabled,
        dashboardEnabled: preferences.dashboard_enabled,
      },
    }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('Monitoring notification preferences could not be saved:', error);
    return NextResponse.json({ error: 'We could not save your monitoring preferences. Please try again.' }, { status: 500 });
  }
}

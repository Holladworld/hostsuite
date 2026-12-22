import { NextResponse } from 'next/server';
import { getVerifiedUser } from '@/lib/supabase-auth';
import { createAdminSupabaseClient } from '@/lib/supabase-admin';
import { listUptimeRobotMonitors, getUptimeRobotConfig } from '@/lib/providers/uptimerobot';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type ProductMetadata = Record<string, unknown>;

function objectValue(value: unknown): ProductMetadata {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as ProductMetadata : {};
}

export async function GET(request: Request) {
  const authenticated = await getVerifiedUser(request);
  const user = authenticated?.user;
  if (!user) return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });

  try {
    const admin = createAdminSupabaseClient();
    const now = new Date().toISOString();
    const { data: instances, error: instanceError } = await admin.from('service_instances')
      .select('id,product_id,service_name,configuration,provider_resource_id,provider_status,expires_at,renewal_due_at,status')
      .eq('user_id', user.id)
      .eq('service_type', 'other')
      .eq('status', 'active')
      .not('provider_resource_id', 'is', null)
      .gt('expires_at', now)
      .order('created_at', { ascending: false })
      .limit(50);
    if (instanceError) throw instanceError;

    const productIds = Array.from(new Set((instances ?? []).map((item) => item.product_id).filter((id): id is string => Boolean(id))));
    const { data: products, error: productError } = productIds.length
      ? await admin.from('billing_products').select('id,metadata').in('id', productIds)
      : { data: [], error: null };
    if (productError) throw productError;
    const monitoringProducts = new Set((products ?? [])
      .filter((product) => objectValue(product.metadata).service_kind === 'availability_monitoring')
      .map((product) => product.id));
    const entitledInstances = (instances ?? []).filter((instance) => instance.product_id && monitoringProducts.has(instance.product_id));

    const { data: subscriptions, error: subscriptionError } = await admin.from('billing_subscriptions')
      .select('product_id')
      .eq('user_id', user.id)
      .eq('status', 'active')
      .gt('current_period_end', now);
    if (subscriptionError) throw subscriptionError;
    const subscriptionProductIds = Array.from(new Set((subscriptions ?? []).map((item) => item.product_id).filter(Boolean)));
    const { data: planProducts, error: planError } = subscriptionProductIds.length
      ? await admin.from('billing_products').select('metadata').in('id', subscriptionProductIds)
      : { data: [], error: null };
    if (planError) throw planError;
    const includedInPlan = (planProducts ?? []).some((product) => {
      const included = objectValue(product.metadata).included_service_kinds;
      return Array.isArray(included) && included.includes('availability_monitoring');
    });

    if (entitledInstances.length && !getUptimeRobotConfig()) {
      return NextResponse.json({ error: 'Monitoring is not connected yet. Please contact HostSuite support.' }, { status: 503 });
    }

    const providerMonitors = entitledInstances.length ? await listUptimeRobotMonitors() : [];
    const providerMonitorById = new Map(providerMonitors.map((monitor) => [monitor.id, monitor]));
    const monitors = entitledInstances.map((instance) => {
      const monitorId = String(instance.provider_resource_id);
      const config = objectValue(instance.configuration);
      const websiteUrl = typeof config.websiteUrl === 'string' ? config.websiteUrl : '';
      const monitor = providerMonitorById.get(monitorId);
      return {
        serviceInstanceId: instance.id,
        monitorId,
        websiteUrl,
        friendlyName: monitor?.friendlyName || instance.service_name,
        status: monitor?.status ?? 'UNKNOWN',
        notificationStatus: instance.provider_status ?? 'active',
        uptimeRatio: monitor?.uptimeRatio ?? null,
        responseTime: monitor?.responseTime ?? null,
        currentStateDuration: monitor?.currentStateDuration ?? null,
        lastIncident: monitor?.lastIncident ?? null,
        expiresAt: instance.expires_at,
        renewalDueAt: instance.renewal_due_at,
        unavailable: !monitor,
      };
    });

    const serviceInstanceIds = entitledInstances.map((instance) => instance.id);
    const [{ data: incidents, error: incidentError }, { data: preferences, error: preferenceError }] = serviceInstanceIds.length
      ? await Promise.all([
        admin.from('monitoring_incidents')
          .select('id,service_instance_id,event_type,event_status,message,occurred_at,duration_seconds')
          .in('service_instance_id', serviceInstanceIds)
          .order('occurred_at', { ascending: false })
          .limit(100),
        admin.from('monitoring_notification_preferences')
          .select('service_instance_id,email_enabled,dashboard_enabled')
          .in('service_instance_id', serviceInstanceIds),
      ])
      : [{ data: [], error: null }, { data: [], error: null }];
    if (incidentError) throw incidentError;
    if (preferenceError) throw preferenceError;

    const incidentsByService = new Map<string, typeof incidents>();
    for (const incident of incidents ?? []) {
      const current = incidentsByService.get(incident.service_instance_id) ?? [];
      current.push(incident);
      incidentsByService.set(incident.service_instance_id, current);
    }
    const preferencesByService = new Map((preferences ?? []).map((item) => [item.service_instance_id, item]));
    const monitorsWithHistory = monitors.map((monitor) => {
      const prefs = preferencesByService.get(monitor.serviceInstanceId);
      return {
        ...monitor,
        incidents: incidentsByService.get(monitor.serviceInstanceId) ?? [],
        notificationPreferences: {
          emailEnabled: prefs?.email_enabled ?? true,
          dashboardEnabled: prefs?.dashboard_enabled ?? true,
        },
      };
    });

    return NextResponse.json({
      entitled: monitors.length > 0 || includedInPlan,
      includedInPlan,
      monitors: monitorsWithHistory,
    }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('Customer monitoring dashboard could not load:', error);
    return NextResponse.json({ error: 'We could not load website monitoring right now.' }, { status: 500 });
  }
}

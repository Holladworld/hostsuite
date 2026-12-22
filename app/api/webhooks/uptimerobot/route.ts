import { timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';
import { createAdminSupabaseClient } from '@/lib/supabase-admin';
import { getUptimeRobotWebhookSecret } from '@/lib/providers/uptimerobot';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function safeEqual(left: string, right: string): boolean {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}

function textValue(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '';
}

export async function POST(request: Request) {
  const secret = getUptimeRobotWebhookSecret();
  if (!secret) return NextResponse.json({ error: 'Webhook is not configured.' }, { status: 503 });

  const authorization = request.headers.get('authorization') ?? '';
  const supplied = authorization.startsWith('Bearer ') ? authorization.slice(7).trim() : '';
  if (!supplied || !safeEqual(supplied, secret)) {
    return NextResponse.json({ error: 'Unauthorized.' }, { status: 401 });
  }

  const payload = await request.json().catch(() => null) as Record<string, unknown> | null;
  if (!payload || typeof payload !== 'object') return NextResponse.json({ error: 'Invalid webhook payload.' }, { status: 400 });

  const monitorId = textValue(payload.monitorID ?? payload.monitorId);
  const alertType = textValue(payload.alertType);
  const timestamp = Number(payload.alertDateTime);
  const eventType = alertType === '1' || alertType.toLowerCase() === 'down'
    ? 'down'
    : alertType === '2' || alertType.toLowerCase() === 'up' ? 'up' : null;
  if (!/^\d+$/.test(monitorId) || !eventType || !Number.isFinite(timestamp) || timestamp <= 0) {
    return NextResponse.json({ error: 'Missing or invalid monitor event fields.' }, { status: 400 });
  }

  try {
    const admin = createAdminSupabaseClient();
    const { data: instances, error: instanceError } = await admin.from('service_instances')
      .select('id,product_id,user_id,expires_at')
      .eq('provider_resource_id', monitorId)
      .eq('service_type', 'other')
      .eq('status', 'active')
      .limit(10);
    if (instanceError) throw instanceError;

    const activeInstance = (instances ?? []).find((instance) =>
      !instance.expires_at || new Date(instance.expires_at).getTime() > Date.now()
    );
    if (!activeInstance) return NextResponse.json({ received: true, ignored: true });

    const { data: product, error: productError } = await admin.from('billing_products')
      .select('metadata')
      .eq('id', activeInstance.product_id)
      .maybeSingle();
    if (productError) throw productError;
    const metadata = product?.metadata && typeof product.metadata === 'object' && !Array.isArray(product.metadata)
      ? product.metadata as Record<string, unknown> : {};
    if (metadata.service_kind !== 'availability_monitoring') {
      return NextResponse.json({ received: true, ignored: true });
    }

    const occurredAt = new Date(timestamp < 10_000_000_000 ? timestamp * 1000 : timestamp).toISOString();
    const providerEventId = `${monitorId}:${alertType}:${Math.floor(timestamp)}`;
    const duration = Number(payload.alertDuration);
    const { error: insertError } = await admin.from('monitoring_incidents').upsert({
      service_instance_id: activeInstance.id,
      provider: 'uptimerobot',
      provider_event_id: providerEventId,
      monitor_id: monitorId,
      event_type: eventType,
      event_status: eventType === 'down' ? 'open' : 'resolved',
      message: textValue(payload.alertDetails) || null,
      occurred_at: occurredAt,
      duration_seconds: Number.isFinite(duration) && duration >= 0 ? Math.floor(duration) : null,
      payload: {
        monitorFriendlyName: textValue(payload.monitorFriendlyName),
        monitorURL: textValue(payload.monitorURL),
        dashboardUrl: textValue(payload.dashboardUrl),
        httpStatusCode: textValue(payload.httpStatusCode),
      },
    }, { onConflict: 'provider,provider_event_id', ignoreDuplicates: true });
    if (insertError) throw insertError;

    return NextResponse.json({ received: true });
  } catch (error) {
    console.error('UptimeRobot webhook could not be recorded:', error);
    return NextResponse.json({ error: 'Unable to record monitoring event.' }, { status: 500 });
  }
}

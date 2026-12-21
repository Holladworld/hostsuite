import { NextResponse } from 'next/server';
import { z } from 'zod';
import { verifyAdmin } from '@/lib/supabase-server';
import { createAdminSupabaseClient } from '@/lib/supabase-admin';

export const dynamic = 'force-dynamic';

const fulfilSchema = z.object({
  serviceId: z.string().uuid(),
  stage: z.enum(['awaiting_purchase', 'purchased', 'configuring', 'connected', 'completed', 'failed']),
  supplierName: z.string().trim().min(2).max(120).optional().or(z.literal('')),
  supplierAccountReference: z.string().trim().max(160).optional(),
  purchaseCost: z.number().finite().nonnegative().optional(),
  purchaseCurrency: z.string().trim().regex(/^[A-Z]{3}$/).default('NGN'),
  renewalCost: z.number().finite().nonnegative().optional(),
  renewalCurrency: z.string().trim().regex(/^[A-Z]{3}$/).default('NGN'),
  purchasedAt: z.string().datetime().optional(),
  internalNotes: z.string().trim().max(3000).optional(),
  internalFailureReason: z.string().trim().min(3).max(3000).optional(),
  username: z.string().trim().max(32).regex(/^[a-zA-Z0-9_]+$/).optional(),
  controlPanelUrl: z.string().url().max(500).optional(),
  renewalDueAt: z.string().datetime().optional(),
}).strict();

const stageNotes: Record<z.infer<typeof fulfilSchema>['stage'], string> = {
  awaiting_purchase: 'Your hosting order is confirmed. We are arranging your hosting account.',
  purchased: 'Your hosting has been secured. We are preparing your account.',
  configuring: 'Your hosting account is being configured.',
  connected: 'Your hosting account is connected to your HostSuite dashboard.',
  completed: 'Your hosting setup is complete. You can now manage it from HostSuite.',
  failed: 'We’re sorry, your hosting setup has been delayed. Our team is reviewing it and will update you shortly.',
};

function validControlPanelUrl(value: string) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password
      && (['', '443', '2083'].includes(url.port))
      && !/\/cpsess\d+(?:\/|$)/i.test(url.pathname)
      && url.hostname.length <= 253;
  } catch { return false; }
}

export async function GET() {
  if (!(await verifyAdmin())) return NextResponse.json({ error: 'Admin only.' }, { status: 403 });
  try {
    const admin = createAdminSupabaseClient();
    const { data, error } = await admin.from('service_instances')
      .select('id,user_id,order_id,service_name,status,configuration,provider,provider_resource_id,control_panel_url,renewal_due_at,created_at,paid_at,fulfilment_stage')
      .eq('service_type', 'hosting')
      .or('status.eq.provisioning_failed,and(status.eq.paid,provider.eq.manual),and(status.in.(active,provisioning),provider.eq.manual,fulfilment_stage.neq.completed)')
      .order('paid_at', { ascending: true })
      .limit(100);
    if (error) throw error;
    const ids = (data ?? []).map((service) => service.id);
    const { data: records, error: recordsError } = ids.length
      ? await admin.from('hosting_supplier_records')
          .select('service_instance_id,supplier_name,supplier_account_reference,purchase_cost,purchase_currency,renewal_cost,renewal_currency,purchased_at,internal_notes,internal_failure_reason')
          .in('service_instance_id', ids)
      : { data: [], error: null };
    if (recordsError) throw recordsError;
    const byService = new Map((records ?? []).map((record) => [record.service_instance_id, record]));
    return NextResponse.json({ services: (data ?? []).map((service) => {
      const configuration = service.configuration && typeof service.configuration === 'object'
        ? service.configuration as Record<string, unknown> : {};
      const record = byService.get(service.id);
      return {
        id: service.id,
        userId: service.user_id,
        orderId: service.order_id,
        name: service.service_name,
        status: service.status,
        domain: typeof configuration.domain === 'string' ? configuration.domain : '',
        managementMode: configuration.managementMode === 'hostsuite' ? 'hostsuite' : 'self',
        createdAt: service.created_at,
        paidAt: service.paid_at,
        stage: service.fulfilment_stage ?? 'awaiting_purchase',
        supplierName: record?.supplier_name ?? '',
        supplierAccountReference: record?.supplier_account_reference ?? '',
        purchaseCost: record?.purchase_cost == null ? '' : String(record.purchase_cost),
        purchaseCurrency: record?.purchase_currency ?? 'NGN',
        renewalCost: record?.renewal_cost == null ? '' : String(record.renewal_cost),
        renewalCurrency: record?.renewal_currency ?? 'NGN',
        purchasedAt: record?.purchased_at ? String(record.purchased_at).slice(0, 10) : '',
        internalNotes: record?.internal_notes ?? '',
        internalFailureReason: record?.internal_failure_reason ?? '',
        username: service.provider_resource_id ?? '',
        controlPanelUrl: service.control_panel_url ?? '',
        renewalDueAt: service.renewal_due_at ?? '',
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
  if (!parsed.success) return NextResponse.json({ error: 'Check the supplier and hosting fulfilment details.' }, { status: 400 });
  const input = parsed.data;
  const needsPanel = input.stage === 'connected' || input.stage === 'completed';
  if (input.stage !== 'failed' && !input.supplierName) {
    return NextResponse.json({ error: 'Enter the hosting supplier before saving progress.' }, { status: 400 });
  }
  if (input.stage === 'failed' && !input.internalFailureReason) {
    return NextResponse.json({ error: 'Add an internal reason before marking this order as failed.' }, { status: 400 });
  }
  if (needsPanel && (!input.username || !input.controlPanelUrl || !validControlPanelUrl(input.controlPanelUrl))) {
    return NextResponse.json({ error: 'Add a valid cPanel username and secure cPanel URL before connecting the account.' }, { status: 400 });
  }

  try {
    const admin = createAdminSupabaseClient();
    const { data: service, error: serviceError } = await admin.from('service_instances')
      .select('id,user_id,order_id,service_type,status,provider,fulfilment_stage,configuration')
      .eq('id', input.serviceId).maybeSingle();
    if (serviceError) throw serviceError;
    if (!service || service.service_type !== 'hosting') return NextResponse.json({ error: 'Hosting order not found.' }, { status: 404 });
    const canStartManual = service.status === 'paid' && service.provider === 'manual';
    const canContinueManual = ['active', 'provisioning'].includes(service.status) && service.provider === 'manual' && service.fulfilment_stage !== 'completed';
    if (service.status !== 'provisioning_failed' && !canStartManual && !canContinueManual) {
      return NextResponse.json({ error: 'This order is not waiting for manual fulfilment.' }, { status: 409 });
    }
    const { data: order, error: orderError } = await admin.from('billing_orders')
      .select('id,status,user_id').eq('id', service.order_id).maybeSingle();
    if (orderError) throw orderError;
    if (!order || order.status !== 'paid' || order.user_id !== service.user_id) {
      return NextResponse.json({ error: 'Only verified paid hosting orders can be fulfilled.' }, { status: 409 });
    }

    const { data: priorSupplierRecord, error: priorSupplierError } = await admin.from('hosting_supplier_records')
      .select('internal_failure_reason').eq('service_instance_id', service.id).maybeSingle();
    if (priorSupplierError) throw priorSupplierError;

    const now = new Date().toISOString();
    const { error: supplierError } = await admin.from('hosting_supplier_records').upsert({
      service_instance_id: service.id,
      supplier_name: input.supplierName || 'Unassigned',
      supplier_account_reference: input.supplierAccountReference || null,
      purchase_cost: input.purchaseCost ?? null,
      purchase_currency: input.purchaseCurrency,
      renewal_cost: input.renewalCost ?? null,
      renewal_currency: input.renewalCurrency,
      purchased_at: input.purchasedAt ?? null,
      internal_notes: input.internalNotes || null,
      internal_failure_reason: input.stage === 'failed' ? input.internalFailureReason : priorSupplierRecord?.internal_failure_reason ?? null,
    }, { onConflict: 'service_instance_id' });
    if (supplierError) throw supplierError;

    const isConnected = needsPanel;
    const isComplete = input.stage === 'completed';
    const config = service.configuration && typeof service.configuration === 'object'
      ? service.configuration as Record<string, unknown> : {};
    const update = await admin.from('service_instances').update({
      fulfilment_stage: input.stage,
      // Claim the service for manual fulfilment immediately. Moving a paid
      // row to provisioning prevents the automatic webhook provisioner from
      // racing this admin workflow and creating a second hosting account.
      status: input.stage === 'failed' ? 'provisioning_failed' : needsPanel ? 'active' : 'provisioning',
      provider_status: input.stage === 'failed' ? 'failed' : needsPanel ? 'active' : 'provisioning',
      ...(input.stage !== 'failed' ? { last_error: null } : {}),
      fulfilment_customer_note: stageNotes[input.stage],
      fulfilment_updated_at: now,
      provider: 'manual',
      ...(isConnected ? {
        status: 'active',
        provider_resource_id: input.username,
        provider_status: 'active',
        control_panel_url: input.controlPanelUrl,
        configuration: { ...config, fulfilmentMode: 'manual' },
        last_error: null,
        provisioned_at: now,
      } : {}),
      ...(input.renewalDueAt
        ? { renewal_due_at: input.renewalDueAt, expires_at: input.renewalDueAt, renewal_status: 'scheduled' }
        : {}),
    }).eq('id', service.id).or('status.eq.provisioning_failed,and(status.eq.paid,provider.eq.manual),and(status.in.(active,provisioning),provider.eq.manual,fulfilment_stage.neq.completed)').select('id').maybeSingle();
    if (update.error) throw update.error;
    if (!update.data) return NextResponse.json({ error: 'This order changed while it was being updated. Refresh and try again.' }, { status: 409 });
    const { error: eventError } = await admin.from('hosting_fulfilment_events').insert({
      service_instance_id: service.id,
      user_id: service.user_id,
      stage: input.stage,
      message: stageNotes[input.stage],
    });
    if (eventError) throw eventError;
    return NextResponse.json({ success: true, connected: isConnected, completed: isComplete });
  } catch (error) {
    console.error('Manual hosting fulfilment failed:', error);
    return NextResponse.json({ error: 'Unable to save the hosting fulfilment details. Please try again.' }, { status: 500 });
  }
}

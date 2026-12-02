import { NextResponse } from 'next/server';
import { z } from 'zod';
import { verifyAdmin } from '@/lib/supabase-server';
import { createAdminSupabaseClient } from '@/lib/supabase-admin';
import { provisionServiceInstance } from '@/lib/services/provisioning';

const bodySchema = z.object({ orderId: z.string().uuid() });

export async function POST(request: Request) {
  if (!(await verifyAdmin())) return NextResponse.json({ error: 'Admin only.' }, { status: 403 });
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'A valid orderId is required.' }, { status: 400 });

  const admin = createAdminSupabaseClient();
  let claimed = false;
  try {
    const { error: prepareError } = await admin.rpc('prepare_billing_order_fulfillment', { p_order_id: parsed.data.orderId });
    if (prepareError) throw prepareError;
    const { data: jobClaim, error: claimError } = await admin.rpc('claim_billing_fulfillment_job', { p_order_id: parsed.data.orderId });
    if (claimError) throw claimError;
    if (!jobClaim) return NextResponse.json({ error: 'Fulfilment is already running or has been completed.' }, { status: 409 });
    claimed = true;

    const { data: instances, error: instancesError } = await admin.from('service_instances')
      .select('id,status').eq('order_id', parsed.data.orderId);
    if (instancesError) throw instancesError;
    for (const instance of instances ?? []) {
      if (instance.status === 'provisioning') throw new Error('SERVICE_INSTANCE_REQUIRES_MANUAL_RECONCILIATION');
      if (instance.status !== 'paid' && instance.status !== 'provisioning_failed') continue;
      const outcome = await provisionServiceInstance(instance.id);
      if (!outcome.ok) throw new Error(`FULFILLMENT_FAILED:${outcome.code}:${outcome.message}`);
    }

    const { error: finishError } = await admin.rpc('finish_billing_fulfillment_job', {
      p_order_id: parsed.data.orderId, p_success: true, p_error: null,
    });
    if (finishError) throw finishError;
    claimed = false;
    return NextResponse.json({ success: true });
  } catch (error) {
    if (claimed) {
      const { error: releaseError } = await admin.rpc('finish_billing_fulfillment_job', {
        p_order_id: parsed.data.orderId, p_success: false,
        p_error: error instanceof Error ? error.message : 'Unknown fulfilment error',
      });
      if (releaseError) console.error('Unable to release admin fulfilment claim', releaseError);
    }
    console.error('Admin fulfilment retry failed', error);
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Unable to retry fulfilment.' }, { status: 409 });
  }
}

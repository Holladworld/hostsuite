import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getVerifiedUser } from '@/lib/supabase-auth';
import { createAdminSupabaseClient } from '@/lib/supabase-admin';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const authenticated = await getVerifiedUser(request);
  const user = authenticated?.user;
  if (!user) return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });

  const reference = new URL(request.url).searchParams.get('reference');
  const parsed = z.string().min(8).max(160).safeParse(reference);
  if (!parsed.success) return NextResponse.json({ error: 'A valid payment reference is required.' }, { status: 400 });

  try {
    const admin = createAdminSupabaseClient();
    const { data: order, error: orderError } = await admin.from('billing_orders')
      .select('id,status,total,currency,provider,provider_reference,metadata,paid_at')
      .eq('user_id', user.id)
      .eq('provider_reference', parsed.data)
      .maybeSingle();
    if (orderError) throw orderError;
    if (!order) return NextResponse.json({ error: 'Payment record not found.' }, { status: 404 });

    const [{ data: invoice, error: invoiceError }, { data: items, error: itemsError }] = await Promise.all([
      admin.from('billing_invoices').select('invoice_number').eq('order_id', order.id).maybeSingle(),
      admin.from('billing_order_items').select('product_id,product_name,quantity,total').eq('order_id', order.id),
    ]);
    if (invoiceError) throw invoiceError;
    if (itemsError) throw itemsError;

    let subscription: Record<string, unknown> | null = null;
    let status = order.status;
    if (order.metadata?.source === 'managed_plan') {
      const { data, error } = await admin.from('billing_subscriptions')
        .select('id,status,interval,next_billing_at,current_period_end,auto_renew,cancel_at_period_end')
        .eq('source_order_id', order.id)
        .maybeSingle();
      if (error) throw error;
      subscription = data;
      if (order.status === 'paid' && !subscription) status = 'processing';
    }

    return NextResponse.json({
      status,
      amount: Number(order.total),
      currency: order.currency,
      provider: order.provider,
      reference: order.provider_reference,
      paidAt: order.paid_at,
      invoiceNumber: invoice?.invoice_number ?? null,
      source: order.metadata?.source === 'managed_plan' ? 'subscription' : 'order',
      planName: typeof order.metadata?.plan_name === 'string' ? order.metadata.plan_name : null,
      interval: typeof order.metadata?.interval === 'string' ? order.metadata.interval : null,
      subscription,
      items: (items ?? []).map((item) => ({
        name: item.product_name,
        quantity: Number(item.quantity),
        total: Number(item.total),
      })),
    }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('Checkout confirmation lookup failed', error);
    return NextResponse.json({ error: 'We could not check this payment yet.' }, { status: 500 });
  }
}

import type { User } from '@supabase/supabase-js';
import { createAdminSupabaseClient } from '@/lib/supabase-admin';

type CustomerUser = Pick<User, 'id' | 'email' | 'user_metadata'>;

export async function getCustomerInvoice(invoiceId: string, user: CustomerUser) {
  const admin = createAdminSupabaseClient();
  const { data: invoice, error: invoiceError } = await admin.from('billing_invoices')
    .select('id,user_id,order_id,invoice_number,status,currency,subtotal,total,payment_fee_total,pricing_snapshot,due_at,paid_at,created_at')
    .eq('id', invoiceId).eq('user_id', user.id).maybeSingle();
  if (invoiceError) throw invoiceError;
  if (!invoice) return null;

  const [{ data: order, error: orderError }, { data: items, error: itemsError }] = await Promise.all([
    admin.from('billing_orders')
      .select('id,status,currency,subtotal,total,provider,provider_reference,created_at,paid_at,discount_total,credit_total,tax_total,payment_fee_total,pricing_snapshot,metadata')
      .eq('id', invoice.order_id).eq('user_id', user.id).maybeSingle(),
    admin.from('billing_order_items')
      .select('id,product_name,quantity,unit_price,total,discount_total,metadata')
      .eq('order_id', invoice.order_id).order('id', { ascending: true }),
  ]);
  if (orderError) throw orderError;
  if (itemsError) throw itemsError;
  if (!order) return null;

  const metadata = order.metadata && typeof order.metadata === 'object'
    ? order.metadata as Record<string, unknown> : {};
  const explicitSubscriptionId = typeof metadata.subscription_id === 'string' ? metadata.subscription_id : null;
  let subscription: Record<string, unknown> | null = null;
  if (explicitSubscriptionId) {
    const { data, error } = await admin.from('billing_subscriptions')
      .select('id,service_name,interval,status,auto_renew,next_billing_at,current_period_start,current_period_end')
      .eq('id', explicitSubscriptionId).eq('user_id', user.id).maybeSingle();
    if (error) throw error;
    subscription = data;
  } else {
    const { data, error } = await admin.from('billing_subscriptions')
      .select('id,service_name,interval,status,auto_renew,next_billing_at,current_period_start,current_period_end')
      .eq('source_order_id', order.id).eq('user_id', user.id).maybeSingle();
    if (error) throw error;
    subscription = data;
    if (!subscription) {
      const { data: lastSubscription, error: lastError } = await admin.from('billing_subscriptions')
        .select('id,service_name,interval,status,auto_renew,next_billing_at,current_period_start,current_period_end')
        .eq('last_order_id', order.id).eq('user_id', user.id).maybeSingle();
      if (lastError) throw lastError;
      subscription = lastSubscription;
    }
  }

  const profile = user.user_metadata && typeof user.user_metadata === 'object'
    ? user.user_metadata as Record<string, unknown> : {};
  const displayName = [profile.first_name, profile.last_name].filter((part) => typeof part === 'string' && part.trim()).join(' ')
    || (typeof profile.full_name === 'string' ? profile.full_name : '')
    || (typeof profile.name === 'string' ? profile.name : '');
  const business = {
    name: typeof profile.company_name === 'string' ? profile.company_name : '',
    registrationNumber: typeof profile.business_registration_number === 'string' ? profile.business_registration_number : '',
    address: typeof profile.business_address === 'string' ? profile.business_address : '',
    city: typeof profile.business_city === 'string' ? profile.business_city : '',
    state: typeof profile.business_state === 'string' ? profile.business_state : '',
    postalCode: typeof profile.business_postal_code === 'string' ? profile.business_postal_code : '',
    country: typeof profile.business_country === 'string' ? profile.business_country : '',
  };
  const renewalPeriod = metadata.subscription_period && typeof metadata.subscription_period === 'object'
    ? metadata.subscription_period as Record<string, unknown> : {};
  const periodStart = typeof renewalPeriod.start === 'string' ? renewalPeriod.start
    : typeof subscription?.current_period_start === 'string' ? subscription.current_period_start\n    : typeof order.paid_at === 'string' ? order.paid_at : null;
  const periodEnd = typeof renewalPeriod.end === 'string' ? renewalPeriod.end
    : typeof subscription?.current_period_end === 'string' ? subscription.current_period_end\n    : typeof subscription?.next_billing_at === 'string' ? subscription.next_billing_at : null;

  return {
    invoice,
    order,
    items: items ?? [],
    customer: { name: displayName, email: user.email ?? '', phone: typeof profile.phone === 'string' ? profile.phone : '' },
    business,
    subscription: subscription ? {
      serviceName: subscription.service_name,
      interval: subscription.interval,
      status: subscription.status,
      autoRenew: subscription.auto_renew,
      periodStart,
      periodEnd,
      nextRenewalAt: typeof renewalPeriod.next_renewal_at === 'string'
        ? renewalPeriod.next_renewal_at
        : typeof subscription.next_billing_at === 'string' ? subscription.next_billing_at : null,
    } : null,
  };
}

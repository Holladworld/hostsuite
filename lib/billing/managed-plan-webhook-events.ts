import { createAdminSupabaseClient } from '@/lib/supabase-admin';
import { markManagedPlanRenewalFailed, recordManagedPlanRenewal } from '@/lib/billing/managed-plan-renewal';

type ProviderEventRecord = Record<string, unknown> & {
  id?: string | number;
  reference?: string;
  invoice_code?: string;
  subscription_code?: string;
  email_token?: string;
  next_payment_date?: string;
  email?: string;
  plan_code?: string;
  paid?: boolean;
  status?: string;
  paid_at?: string;
  description?: string;
  message?: string;
  tx_ref?: string;
  amount?: number | string;
  currency?: string;
  processor_response?: string;
  created_at?: string;
  customer?: ProviderEventRecord;
  subscription?: ProviderEventRecord;
  plan?: ProviderEventRecord;
  transaction?: ProviderEventRecord;
};

type PaystackPayload = { event?: string; data?: ProviderEventRecord };
type FlutterwavePayload = { id?: string | number; type?: string; event?: string; data?: ProviderEventRecord };

export async function processPaystackManagedPlanEvent(payload: PaystackPayload): Promise<boolean> {
  const event = payload.event ?? '';
  const data = payload.data ?? {};
  const reference = typeof data.reference === 'string' ? data.reference : (typeof data.transaction?.reference === 'string' ? data.transaction.reference : null);
  const subscription = data.subscription ?? data;
  const code = typeof subscription.subscription_code === 'string' ? subscription.subscription_code : null;
  const admin = createAdminSupabaseClient();

  if (event === 'subscription.create') {
    const planCode = subscription.plan?.plan_code ?? data.plan?.plan_code;
    const email = subscription.customer?.email ?? data.customer?.email;
    const token = subscription.email_token ?? data.email_token;
    if (code && typeof planCode === 'string' && typeof email === 'string') {
      const normalizedEmail = email.toLowerCase();
      const { data: order, error } = await admin.from('billing_orders').select('id')
        .eq('provider','paystack').eq('metadata->>source','managed_plan')
        .eq('metadata->>provider_plan_id',planCode).eq('metadata->>customer_email',normalizedEmail)
        .in('status',['pending','paid']).order('created_at',{ascending:false}).limit(1).maybeSingle();
      if(error) throw error;
      if(order){
        const {data:linked,error:linkedError}=await admin.from('billing_subscriptions').select('id').eq('source_order_id',order.id).maybeSingle();
        if(linkedError) throw linkedError;
        const {error:credentialError}=await admin.from('billing_subscription_provider_credentials').upsert({
          order_id:order.id,subscription_id:linked?.id??null,provider:'paystack',
          provider_subscription_id:code,provider_subscription_token:typeof token==='string'?token:null,
          provider_plan_id:planCode,provider_customer_email:normalizedEmail,
          provider_next_billing_at:typeof subscription.next_payment_date==='string'?subscription.next_payment_date:null,
          updated_at:new Date().toISOString()
        },{onConflict:'order_id'});
        if(credentialError) throw credentialError;
        if(linked?.id&&typeof subscription.next_payment_date==='string'){
          const {error:updateError}=await admin.from('billing_subscriptions').update({
            next_billing_at:subscription.next_payment_date,current_period_end:subscription.next_payment_date
          }).eq('id',linked.id);
          if(updateError) throw updateError;
        }
      }
    }
    return true;
  }

  if (event === 'invoice.update') {
    const transactionReference = typeof data.transaction?.reference==='string'?data.transaction.reference:reference;
    const paid = data.paid===true||data.status==='success'||data.transaction?.status==='success';
    if(paid&&transactionReference&&code){
      const secret=process.env.PAYSTACK_SECRET_KEY;
      if(!secret) throw new Error('PAYSTACK_NOT_CONFIGURED');
      const response=await fetch(`https://api.paystack.co/transaction/verify/${encodeURIComponent(transactionReference)}`,{
        headers:{Authorization:`Bearer ${secret}`},cache:'no-store',signal:AbortSignal.timeout(15000)
      });
      const result=await response.json();
      const tx=result?.data;
      if(!response.ok||!result?.status||tx?.status!=='success') throw new Error('PAYSTACK_RENEWAL_VERIFICATION_FAILED');
      const settled=await recordManagedPlanRenewal({
        provider:'paystack',providerSubscriptionId:code,reference:transactionReference,
        amount:Number(tx.amount)/100,currency:tx.currency,
        paidAt:typeof data.paid_at==='string'?data.paid_at:new Date().toISOString(),
        nextBillingAt:typeof subscription.next_payment_date==='string'?subscription.next_payment_date:null
      });
      if(!settled) throw new Error('PAYSTACK_RENEWAL_SUBSCRIPTION_NOT_FOUND');
    }
    return true;
  }

  if(event==='invoice.payment_failed'){
    await markManagedPlanRenewalFailed({provider:'paystack',providerSubscriptionId:code,reason:data.description??data.message??'Paystack could not collect the recurring payment.'});
    return true;
  }

  if(event==='subscription.not_renew'||event==='subscription.disable'){
    if(code){
      const {data:credential,error:credentialError}=await admin.from('billing_subscription_provider_credentials')
        .select('subscription_id').eq('provider','paystack').eq('provider_subscription_id',code).maybeSingle();
      if(credentialError) throw credentialError;
      if(credential?.subscription_id){
        const {data:sub,error:subError}=await admin.from('billing_subscriptions')
          .select('id,current_period_end').eq('id',credential.subscription_id).maybeSingle();
        if(subError) throw subError;
        if(sub){
          const paidThrough=!!sub.current_period_end&&new Date(sub.current_period_end)>new Date();
          const disabled=event==='subscription.disable';
          const {error}=await admin.from('billing_subscriptions').update({
            auto_renew:false,cancel_at_period_end:true,
            status:disabled&&!paidThrough?'cancelled':'active',cancelled_at:new Date().toISOString()
          }).eq('id',sub.id);
          if(error) throw error;
        }
      }
    }
    return true;
  }

  if(event==='charge.failed'&&reference){
    const {data:order,error}=await admin.from('billing_orders').select('id').eq('provider','paystack').eq('provider_reference',reference).maybeSingle();
    if(error) throw error;
    if(order){
      const {error:orderError}=await admin.from('billing_orders').update({status:'failed'}).eq('id',order.id);
      if(orderError) throw orderError;
      const {error:invoiceError}=await admin.from('billing_invoices').update({status:'void'}).eq('order_id',order.id);
      if(invoiceError) throw invoiceError;
    }
    return true;
  }
  return false;
}

export async function findFlutterwaveSubscriptionByTransaction(transactionId:string|number,secret:string){
  const url=new URL('https://api.flutterwave.com/v3/subscriptions');
  url.searchParams.set('transaction_id',String(transactionId));
  const response=await fetch(url,{headers:{Authorization:`Bearer ${secret}`},cache:'no-store',signal:AbortSignal.timeout(15000)});
  const result=await response.json();
  if(!response.ok||result?.status!=='success') throw new Error('FLUTTERWAVE_SUBSCRIPTION_LOOKUP_FAILED');
  const matches=Array.isArray(result.data)?result.data:result.data?[result.data]:[];
  return matches[0]?.id!=null?String(matches[0].id):null;
}

export async function processFlutterwaveManagedPlanEvent(payload:FlutterwavePayload):Promise<boolean>{
  const data=payload.data??{};
  const event=payload.type??payload.event??'';
  const email=typeof data.customer?.email==='string'?data.customer.email.toLowerCase():null;
  const admin=createAdminSupabaseClient();

  if(event==='subscription.cancelled'){
    const planId=data.plan?.id!=null?String(data.plan.id):null;
    if(email&&planId){
      const {data:credentials,error}=await admin.from('billing_subscription_provider_credentials')
        .select('subscription_id').eq('provider','flutterwave').eq('provider_customer_email',email)
        .eq('provider_plan_id',planId).limit(2);
      if(error) throw error;
      if(credentials?.length===1&&credentials[0].subscription_id){
        const {data:sub,error:subError}=await admin.from('billing_subscriptions').select('id,current_period_end').eq('id',credentials[0].subscription_id).maybeSingle();
        if(subError) throw subError;
        if(sub){
          const paidThrough=!!sub.current_period_end&&new Date(sub.current_period_end)>new Date();
          const {error:updateError}=await admin.from('billing_subscriptions').update({
            auto_renew:false,cancel_at_period_end:true,status:paidThrough?'active':'cancelled',cancelled_at:new Date().toISOString()
          }).eq('id',sub.id);
          if(updateError) throw updateError;
        }
      }
    }
    return true;
  }

  if(event==='charge.completed'){
    const reference=typeof data.tx_ref==='string'?data.tx_ref:null;
    const transactionId=data.id;
    if(!reference||transactionId==null) return true;
    const {data:order,error:orderError}=await admin.from('billing_orders').select('id')
      .eq('provider','flutterwave').eq('provider_reference',reference).maybeSingle();
    if(orderError) throw orderError;
    if(order) return false; // Initial order is handled by the atomic checkout settlement below.
    const secret=process.env.FLW_SECRET_KEY;
    if(!secret) throw new Error('FLUTTERWAVE_NOT_CONFIGURED');
    const verify=await fetch(`https://api.flutterwave.com/v3/transactions/${encodeURIComponent(String(transactionId))}/verify`,{
      headers:{Authorization:`Bearer ${secret}`},cache:'no-store',signal:AbortSignal.timeout(15000)
    });
    const result=await verify.json();
    const tx=result?.data;
    if(!verify.ok||result?.status!=='success') throw new Error('FLUTTERWAVE_RENEWAL_VERIFICATION_FAILED');
    if(tx?.status!=='successful'){
      await markManagedPlanRenewalFailed({provider:'flutterwave',customerEmail:email,amount:Number(tx?.amount??data.amount)||null,reason:tx?.processor_response??tx?.status??'Flutterwave recurring payment failed.'});
      return true;
    }
    const providerSubscriptionId=await findFlutterwaveSubscriptionByTransaction(transactionId,secret);
    if(!providerSubscriptionId||!email) throw new Error('FLUTTERWAVE_RENEWAL_SUBSCRIPTION_NOT_FOUND');
    const settled=await recordManagedPlanRenewal({
      provider:'flutterwave',providerSubscriptionId,reference,amount:Number(tx.amount),currency:tx.currency,
      paidAt:typeof tx.created_at==='string'?tx.created_at:new Date().toISOString()
    });
    if(!settled) throw new Error('FLUTTERWAVE_RENEWAL_NOT_MATCHED');
    return true;
  }
  return false;
}

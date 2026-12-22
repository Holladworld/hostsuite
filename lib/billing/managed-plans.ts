import { createAdminSupabaseClient } from '@/lib/supabase-admin';
export type ManagedPlanKey = 'starter_ops' | 'managed_growth';
export type ManagedPlanInterval = 'monthly' | 'quarterly' | 'yearly';
const planNames: Record<ManagedPlanKey,string> = {starter_ops:'Starter Ops',managed_growth:'Managed Growth'};
export async function getManagedPlan(planKey:ManagedPlanKey,interval:ManagedPlanInterval) {
 const admin=createAdminSupabaseClient();
 const {data:product,error}=await admin.from('billing_products').select('id,name,slug,price,currency,active,interval,metadata')
  .eq('product_type','managed_service').eq('billing_mode','subscription').eq('active',true)
  .eq('interval',interval).eq('metadata->>plan_key',planKey).maybeSingle();
 if(error) throw error;
 if(!product) return null;
 const metadata=product.metadata&&typeof product.metadata==='object'?product.metadata as Record<string,unknown>:{};
 const pricingStage=metadata.pricing_stage==='standard'?'standard':'launch';
 const amount=Number(product.price);
 if(!Number.isFinite(amount)||amount<=0) throw new Error('Managed plan price is invalid.');
 if(pricingStage==='launch'&&interval!=='yearly') throw new Error('Launch offers are annual one-time payments only.');
 return {id:product.id as string,slug:product.slug as string,name:(typeof metadata.public_name==='string'&&metadata.public_name.trim()?metadata.public_name:planNames[planKey]),interval,amount,currency:product.currency as string,pricingStage,metadata};
}
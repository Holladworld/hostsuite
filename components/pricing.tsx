'use client';

import { useEffect, useMemo, useState } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { PRICING } from '@/lib/constants';
import { formatNaira } from '@/lib/format';
import { supabase } from '@/lib/supabase-client';

type BillingProduct = { id: string; name: string; slug: string; price: number; interval: 'monthly' | 'quarterly' | 'yearly'; metadata: Record<string, unknown> };

const intervalLabels = { monthly: 'Monthly', quarterly: 'Quarterly', yearly: 'Yearly' } as const;

export function Pricing() {
  const reduceMotion = useReducedMotion();
  const [products, setProducts] = useState<BillingProduct[]>([]);
  const [interval, setInterval] = useState<'monthly' | 'quarterly' | 'yearly'>('yearly');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    void (async () => {
      const { data, error } = await supabase.from('billing_products')
        .select('id,name,slug,price,interval,metadata')
        .eq('active', true).eq('product_type', 'managed_service')
        .eq('billing_mode', 'subscription').order('price');
      if (!error) setProducts((data ?? []) as BillingProduct[]);
      setLoading(false);
    })();
  }, []);

  const stage = products.some((product) => product.metadata.pricing_stage === 'standard') ? 'standard' : 'launch';
  const availableProducts = useMemo(
    () => products.filter((product) => product.metadata.pricing_stage === stage),
    [products, stage],
  );
  const intervals = (['monthly', 'quarterly', 'yearly'] as const).filter((value) =>
    availableProducts.some((product) => product.interval === value),
  );
  const selectedInterval = intervals.includes(interval) ? interval : intervals[0] ?? 'yearly';
  const reduce = reduceMotion ?? false;

  return (
    <section id="pricing" className="scroll-mt-20 bg-[#FFFEFC] py-20 sm:py-24 lg:py-28">
      <div className="mx-auto max-w-[1500px] px-5 sm:px-9 lg:px-16 xl:px-24">
        <div className="grid gap-8 border-b border-[#E5DCEC] pb-10 lg:grid-cols-[0.85fr_1.15fr] lg:items-end">
          <div>
            <p className="font-mono-data text-[10px] uppercase tracking-[0.2em] text-[#5D2A86]">Website care &amp; support</p>
            <h2 className="mt-6 max-w-[650px] font-display text-[clamp(3rem,5.4vw,5.8rem)] leading-[0.9] tracking-[-0.06em] text-[#281936]">The right level of care. <em className="font-normal text-[#5D2A86]">Nothing extra.</em></h2>
          </div>
          <div className="flex flex-col items-start gap-5 lg:items-end">
            <p className="max-w-[490px] text-sm leading-7 text-[#71657B] lg:text-right">Choose the support that suits your business today. Subscribe securely and manage your service from your HostSuite dashboard.</p>
            {intervals.length > 1 && <div className="inline-flex border-b border-[#E5DCEC]">
              {intervals.map((value) => <button key={value} type="button" onClick={() => setInterval(value)} aria-pressed={selectedInterval === value} className={`border-b-2 px-4 py-3 text-xs font-semibold transition ${selectedInterval === value ? 'border-[#5D2A86] text-[#5D2A86]' : 'border-transparent text-[#8A7E93] hover:text-[#281936]'}`}>{intervalLabels[value]}</button>)}
            </div>}
          </div>
        </div>

        <div className="mt-3 border-t border-[#E8E1D8]">
          {PRICING.filter((plan) => plan.id !== 'enterprise').map((plan, index) => {
            const product = availableProducts.find((item) => item.metadata.plan_key === plan.id && item.interval === selectedInterval);
            const catalogueFeatures = Array.isArray(product?.metadata.features)
              ? product.metadata.features.filter((feature): feature is string => typeof feature === 'string')
              : [];
            const features = catalogueFeatures.length ? catalogueFeatures : plan.features;
            const tagline = typeof product?.metadata.tagline === 'string' ? product.metadata.tagline : plan.tagline;
            const publicName = typeof product?.metadata.public_name === 'string' ? product.metadata.public_name : plan.name;
            return (
              <motion.article key={plan.id} initial={false} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true, amount: 0.2 }} transition={{ duration: 0.5, delay: reduce ? 0 : index * 0.05 }} className="grid gap-6 border-b border-[#E8E1D8] py-8 lg:grid-cols-[0.85fr_0.7fr_1.5fr_auto] lg:items-start lg:gap-8">
                <div>
                  {plan.popular && <p className="mb-2 font-mono-data text-[9px] font-semibold uppercase tracking-[0.16em] text-[#5D2A86]">Recommended</p>}
                  <h3 className="font-display text-2xl leading-tight tracking-[-0.04em] text-[#281936]">{publicName}</h3>
                  <p className="mt-2 max-w-xs text-sm leading-6 text-[#71657B]">{tagline}</p>
                </div>
                <div>
                  {loading ? <p className="text-sm text-[#8A7E93]">Loading price…</p> : product ? <>
                    <p className="font-mono-data text-2xl font-medium tracking-tight text-[#281936] sm:text-3xl">{formatNaira(Number(product.price))}</p>
                    <p className="mt-1 text-xs text-[#8A7E93]">per {product.interval === 'yearly' ? 'year' : product.interval === 'quarterly' ? '3 months' : 'month'}</p>
                    {stage === 'launch' && <p className="mt-2 text-xs font-semibold text-[#5D2A86]">Launch offer · one payment for the year</p>}
                  </> : <p className="text-sm text-[#8A7E93]">Currently unavailable</p>}
                </div>
                <ul className="grid gap-x-5 gap-y-2 sm:grid-cols-2">
                  {features.map((feature) => <li key={feature} className="flex items-start gap-2 text-sm leading-6 text-[#71657B]"><span className="mt-[0.55rem] h-1 w-1 shrink-0 rounded-full bg-[#5D2A86]" />{feature}</li>)}
                </ul>
                <div className="lg:pt-1">
                  <Button asChild disabled={!product} className="h-11 w-full rounded-none bg-[#281936] px-5 text-white hover:bg-[#5D2A86] lg:w-auto">
                    <Link href={product ? `/portal/managed-plan?plan=${encodeURIComponent(String(product.metadata.plan_key))}&interval=${encodeURIComponent(product.interval)}` : '#pricing'}>Subscribe to this service</Link>
                  </Button>
                </div>
              </motion.article>
            );
          })}
        </div>
        <div className="mt-8 grid gap-6 border-t border-[#E5DCEC] pt-7 lg:grid-cols-[1fr_auto] lg:items-center">
          <div><h3 className="font-display text-xl font-semibold text-[#281936]">Custom Infrastructure Management</h3><p className="mt-1 max-w-2xl text-sm leading-6 text-[#71657B]">For VPS, dedicated servers, cloud environments and complex applications. Every engagement starts with a technical assessment and a written quotation; this is not part of the standard subscriptions.</p></div>
          <Button asChild variant="outline" className="h-11 rounded-lg border-[#5D2A86] px-5 text-sm font-bold text-[#5D2A86] hover:bg-[#F2ECF7]"><Link href="/#diagnostic">Start an assessment</Link></Button>
        </div>
        <div className="mt-7 flex flex-col gap-3 border-t border-[#E5DCEC] pt-6 sm:flex-row sm:items-center sm:justify-between"><div><h3 className="font-display text-xl font-semibold text-[#281936]">Need one service without a subscription?</h3><p className="mt-1 max-w-2xl text-sm leading-6 text-[#71657B]">Browse individual website setup, analytics, business profile, backup and monitoring services.</p></div><Button asChild variant="outline" className="h-11 shrink-0 rounded-lg border-[#5D2A86] px-5 text-sm font-bold text-[#5D2A86] hover:bg-[#F2ECF7]"><Link href="/individual-services">View individual services</Link></Button></div>
        <div className="mt-7 flex flex-col gap-3 border-t border-[#E5DCEC] pt-6 sm:flex-row sm:items-center sm:justify-between"><p className="max-w-xl text-sm leading-6 text-[#8A7E93]">Need a one-off fix or help with a problem outside these plans? Tell us what is happening and we will help you find the right next step.</p><Button asChild variant="outline" className="h-11 shrink-0 rounded-lg border-[#5D2A86] px-5 text-sm font-bold text-[#5D2A86] hover:bg-[#F2ECF7]"><Link href="/#diagnostic">Get help with a website issue</Link></Button></div>
      </div>
    </section>
  );
}

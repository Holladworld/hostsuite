'use client';

import { Suspense, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { ArrowLeft, ArrowRight, CheckCircle2, Loader2, ShieldCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/lib/supabase-client';
import { formatNaira } from '@/lib/format';

type Plan = { id: string; name: string; tagline: string; features: string[]; interval: 'monthly' | 'quarterly' | 'yearly'; pricingStage: 'launch' | 'standard'; amount: number; checkoutFeeAmount: number; checkoutFeeRatePct: number; totalAmount: number; currency: string; provider: 'paystack' | 'flutterwave' };

export default function ManagedPlanCheckoutPage() {
  return <Suspense fallback={<div className="flex min-h-screen items-center justify-center"><Loader2 className="h-7 w-7 animate-spin" /></div>}><ManagedPlanCheckout /></Suspense>;
}

function ManagedPlanCheckout() {
  const params = useSearchParams();
  const router = useRouter();
  const { user, session, loading } = useAuth();
  const planKey = params.get('plan') ?? '';
  const interval = params.get('interval') ?? 'monthly';
  const [plan, setPlan] = useState<Plan | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [autoRenew, setAutoRenew] = useState(false);
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [recurringConsent, setRecurringConsent] = useState(false);
  const [idempotencyKey, setIdempotencyKey] = useState('');
  const [infrastructureChoice, setInfrastructureChoice] = useState<'standard' | 'server' | 'unknown' | ''>('');

  useEffect(() => { setIdempotencyKey(crypto.randomUUID()); }, [planKey, interval]);

  useEffect(() => {
    if (loading) return;
    if (!user) {
      const next = `/portal/managed-plan?plan=${encodeURIComponent(planKey)}&interval=${encodeURIComponent(interval)}`;
      router.replace(`/portal?next=${encodeURIComponent(next)}`);
      return;
    }
    if (!['starter_ops', 'managed_growth'].includes(planKey) || !['monthly', 'quarterly', 'yearly'].includes(interval)) {
      setError('That plan selection is not valid. Please return to pricing and choose a plan again.');
      return;
    }
    let active = true;
    fetch(`/api/billing/managed-plans?plan=${encodeURIComponent(planKey)}&interval=${encodeURIComponent(interval)}`, { cache: 'no-store' })
      .then(async (response) => {
        const result = await response.json();
        if (!response.ok) throw new Error(result.error ?? 'This plan is not available.');
        if (active) setPlan(result as Plan);
      })
      .catch((err) => { if (active) setError(err instanceof Error ? err.message : 'We could not load this plan.'); });
    return () => { active = false; };
  }, [loading, user, router, planKey, interval]);

  async function beginCheckout() {
    if (!session?.access_token) { setError('Your sign-in session has expired. Please sign in again.'); return; }
    if (!idempotencyKey) { setError('Preparing secure checkout. Please try again in a moment.'); return; }
    if (infrastructureChoice !== 'standard') { setError('Confirm that your website uses a supported platform or standard managed hosting before continuing.'); return; }
    if (!termsAccepted) { setError('Please accept the managed-care terms before continuing.'); return; }
    if (autoRenew && !recurringConsent) { setError('Please authorize recurring payments, or turn automatic renewal off.'); return; }
    setBusy(true); setError('');
    try {
      const response = await fetch('/api/billing/managed-plans', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify({ planKey, interval, autoRenew, termsAccepted, recurringConsent, infrastructureChoice, idempotencyKey }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? 'We could not start checkout.');
      window.location.assign(result.authorizationUrl);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'We could not start checkout. Please try again.');
      setBusy(false);
    }
  }

  if (loading || !user || (!plan && !error)) return <div className="flex min-h-screen items-center justify-center"><Loader2 className="h-7 w-7 animate-spin text-primary" /></div>;

  const period = plan?.interval === 'yearly' ? 'year' : plan?.interval === 'quarterly' ? '3 months' : 'month';
  return <main className="min-h-screen bg-[#FFFFFF] px-4 py-10 text-[#000000] sm:py-16">
    <div className="mx-auto max-w-3xl">
      <Link href="/#pricing" className="inline-flex items-center gap-2 text-sm text-[#555555] hover:text-[#000000]"><ArrowLeft className="h-4 w-4" /> Back to pricing</Link>
      <div className="mt-8 border-b border-[#E5E5E5] pb-7">
        <p className="font-mono-data text-[10px] uppercase tracking-[0.2em] text-[#5D2A86]">HostSuite managed care</p>
        <h1 className="mt-3 font-display text-4xl tracking-tight sm:text-5xl">Review your plan.</h1>
        <p className="mt-3 max-w-xl text-sm leading-7 text-[#555555]">Automatic renewal is optional and off by default. Launch offers are one-time annual payments.</p>
      </div>
      {error && <div role="alert" className="mt-6 rounded-xl border border-red-300 bg-red-50 p-4 text-sm text-red-800">{error}</div>}
      {plan && <section className="mt-8 rounded-2xl border border-[#E5E5E5] bg-white p-6 shadow-sm sm:p-8">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div><p className="text-xs font-semibold uppercase tracking-[0.15em] text-[#5D2A86]">Selected plan</p><h2 className="mt-2 font-display text-3xl">{plan.name}</h2><p className="mt-1 text-sm text-[#555555]">{autoRenew ? `Recurring every ${period} managed care` : `One ${period} of managed care`}</p></div>
          <div className="text-right"><p className="font-mono-data text-3xl font-semibold">{formatNaira(plan.totalAmount)}</p><p className="mt-1 text-xs text-[#666666]">total per {period}</p><p className="mt-2 text-xs text-[#666666]">Plan {formatNaira(plan.amount)} + checkout fee ({plan.checkoutFeeRatePct}%) {formatNaira(plan.checkoutFeeAmount)}</p></div>
        </div>
        {plan.tagline && <p className="mt-3 max-w-xl text-sm leading-6 text-[#555555]">{plan.tagline}</p>}
        {plan.features.length > 0 && <ul className="mt-5 grid gap-2 sm:grid-cols-2">{plan.features.map((feature) => <li key={feature} className="flex items-start gap-2 text-sm leading-5 text-[#555555]"><CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#5D2A86]" />{feature}</li>)}</ul>}
        <div className="my-7 border-t border-[#E5E5E5]" />
        <div className="flex items-start gap-3 text-sm leading-6 text-[#555555]"><ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-[#5D2A86]" /><p>Payment is processed securely by {session ? 'HostSuite’s configured payment provider' : 'the payment provider'}. The amount is calculated on the server from HostSuite’s active plan price.</p></div>

        <div className="mt-6 rounded-xl border border-[#E5E5E5] p-4">
          <p className="text-sm font-semibold text-[#000000]">Does your website require server-level infrastructure management?</p>
          <p className="mt-1 text-xs leading-5 text-[#555555]">Almost every website runs on a server. This asks whether you need to manage the server itself. Standard plans cover supported website platforms and ordinary managed hosting.</p>
          <div className="mt-4 space-y-3">
            <label className="flex cursor-pointer items-start gap-3 text-sm leading-5"><input type="radio" name="infrastructureChoice" value="standard" checked={infrastructureChoice === 'standard'} onChange={() => setInfrastructureChoice('standard')} className="mt-1 accent-[#5D2A86]" /><span><strong className="block">No — Standard website platform or managed hosting</strong><span className="text-xs text-[#666666]">For example, WordPress on ordinary cPanel hosting, Shopify, Wix, Squarespace or Webflow.</span></span></label>
            <label className="flex cursor-pointer items-start gap-3 text-sm leading-5"><input type="radio" name="infrastructureChoice" value="server" checked={infrastructureChoice === 'server'} onChange={() => setInfrastructureChoice('server')} className="mt-1 accent-[#5D2A86]" /><span><strong className="block">Yes — VPS, dedicated server or cloud infrastructure</strong><span className="text-xs text-[#666666]">This requires a separate Custom Infrastructure Management assessment.</span></span></label>
            <label className="flex cursor-pointer items-start gap-3 text-sm leading-5"><input type="radio" name="infrastructureChoice" value="unknown" checked={infrastructureChoice === 'unknown'} onChange={() => setInfrastructureChoice('unknown')} className="mt-1 accent-[#5D2A86]" /><span><strong className="block">I don't know</strong><span className="text-xs text-[#666666]">Contact HostSuite so we can help identify the right service before payment.</span></span></label>
          </div>
          {(infrastructureChoice === 'server' || infrastructureChoice === 'unknown') && <div className="mt-4 rounded-lg border border-[#5D2A86]/20 bg-[#F7F7F7] p-3 text-sm text-[#51445F]">Standard subscriptions cannot be purchased with this selection. <Link href="/?issue=custom-build#diagnostic" className="font-semibold text-[#5D2A86] underline">Request a custom assessment</Link>.</div>}
        </div>

        {plan.pricingStage === 'standard' && <label className="mt-6 flex cursor-pointer items-start gap-3 rounded-xl border border-[#E5E5E5] bg-[#F7F7F7] p-4">
          <input type="checkbox" checked={autoRenew} onChange={(event) => { setAutoRenew(event.target.checked); setRecurringConsent(false); setIdempotencyKey(crypto.randomUUID()); }} className="mt-1 h-4 w-4 accent-[#5D2A86]" />
          <span><span className="block text-sm font-semibold text-[#000000]">Keep my managed-care plan renewing automatically</span><span className="mt-1 block text-xs leading-5 text-[#555555]">Optional. If enabled, you will be charged {formatNaira(plan.totalAmount)} every {period} until you cancel. You can switch this off at any time; cancellation will stop the next charge while your already-paid service period remains active.</span></span>
        </label>}

        {autoRenew && <p className="mt-3 text-xs leading-5 text-[#555555]">{plan.provider === 'flutterwave' ? 'Flutterwave recurring subscriptions require a card payment method.' : 'Paystack recurring subscriptions support cards and eligible Nigerian direct-debit authorizations.'}</p>}
        {plan.pricingStage === 'standard' && autoRenew && <label className="mt-4 flex cursor-pointer items-start gap-3 text-sm leading-6 text-[#51445F]">
          <input type="checkbox" checked={recurringConsent} onChange={(event) => setRecurringConsent(event.target.checked)} className="mt-1 h-4 w-4 accent-[#5D2A86]" />
          <span>I authorize HostSuite and its payment provider to charge my selected payment method {formatNaira(plan.totalAmount)} every {period} for this managed-care plan until I cancel. I understand the recurring amount and billing frequency, and that I can turn off renewal from my billing dashboard.</span>
        </label>}

        <label className="mt-4 flex cursor-pointer items-start gap-3 text-sm leading-6 text-[#51445F]">
          <input type="checkbox" checked={termsAccepted} onChange={(event) => setTermsAccepted(event.target.checked)} className="mt-1 h-4 w-4 accent-[#5D2A86]" />
          <span>I agree to HostSuite’s <Link href="/terms" className="font-semibold text-[#5D2A86] underline underline-offset-2">Terms of Service</Link> and <Link href="/service-policy" className="font-semibold text-[#5D2A86] underline underline-offset-2">Managed Service Policy</Link>, including the scope and infrastructure eligibility rules.</span>
        </label>

        {(plan.pricingStage === 'launch' || !autoRenew) && <p className="mt-3 rounded-lg bg-[#F7F7F7] p-3 text-xs leading-5 text-[#555555]">Automatic renewal is off. You will pay for this {period} only; HostSuite will not automatically charge you again. You can purchase another term later.</p>}

        <Button onClick={beginCheckout} disabled={busy || !idempotencyKey || infrastructureChoice !== 'standard' || !termsAccepted || (autoRenew && !recurringConsent)} className="mt-8 h-12 w-full rounded-none bg-[#000000] text-white hover:bg-[#5D2A86]">
          {busy ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" /> Connecting to payment…</> : <>Continue to secure payment <ArrowRight className="ml-2 h-4 w-4" /></>}
        </Button>
        <p className="mt-3 text-center text-xs text-[#666666]">Signed in as {user.email}</p>
      </section>}
    </div>
  </main>;
}

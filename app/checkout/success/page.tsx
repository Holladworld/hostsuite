'use client';

import { Suspense, useCallback, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import Script from 'next/script';
import { CheckCircle2, Clock3, Loader2, RefreshCw, XCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/lib/supabase-client';
import { formatNaira } from '@/lib/format';

type Confirmation = {
  status: string;
  amount: number;
  currency: string;
  provider: string;
  reference: string;
  paidAt: string | null;
  invoiceNumber: string | null;
  source: 'subscription' | 'order';
  planName: string | null;
  interval: string | null;
  subscription: { status: string; next_billing_at: string | null; current_period_end: string | null; auto_renew: boolean } | null;
  items: { name: string; quantity: number; total: number }[];
};

declare global {
  interface Window {
    gtag?: (...args: unknown[]) => void;
  }
}

function PurchaseConfirmation() {
  const params = useSearchParams();
  const router = useRouter();
  const { user, session, loading } = useAuth();
  const reference = params.get('reference') ?? params.get('trxref') ?? params.get('tx_ref') ?? '';
  const [result, setResult] = useState<Confirmation | null>(null);
  const [error, setError] = useState('');
  const [checking, setChecking] = useState(false);

  const checkStatus = useCallback(async () => {
    if (!session?.access_token || !reference) return;
    setChecking(true);
    setError('');
    try {
      const response = await fetch(`/api/billing/checkout-status?reference=${encodeURIComponent(reference)}`, {
        cache: 'no-store',
        headers: { Authorization: `Bearer ${session.access_token}` },
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? 'We could not check this payment yet.');
      setResult(data as Confirmation);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'We could not check this payment yet.');
    } finally {
      setChecking(false);
    }
  }, [session?.access_token, reference]);

  useEffect(() => {
    if (!loading && !user) {
      const next = `/checkout/success?reference=${encodeURIComponent(reference)}`;
      router.replace(`/portal?next=${encodeURIComponent(next)}`);
    }
  }, [loading, user, router, reference]);

  useEffect(() => {
    if (user && session?.access_token && reference) void checkStatus();
  }, [user, session?.access_token, reference, checkStatus]);

  useEffect(() => {
    if (result?.status !== 'paid' || !result.paidAt || !result.reference) return;
    const conversionId = process.env.NEXT_PUBLIC_GOOGLE_ADS_CONVERSION_ID;
    const conversionLabel = process.env.NEXT_PUBLIC_GOOGLE_ADS_PURCHASE_LABEL;
    if (!conversionId || !conversionLabel || !window.gtag) return;
    const key = `hostsuite:ads-purchase:${result.reference}`;
    try {
      if (window.localStorage.getItem(key)) return;
      window.gtag('event', 'conversion', {
        send_to: `${conversionId}/${conversionLabel}`,
        value: result.amount,
        currency: result.currency,
        transaction_id: result.reference,
      });
      window.localStorage.setItem(key, '1');
    } catch {
      // The payment remains confirmed even if browser storage blocks conversion de-duplication.
    }
  }, [result]);

  const paid = result?.status === 'paid';
  const failed = result?.status === 'failed' || result?.status === 'cancelled';
  const pending = !paid && !failed;
  const isSubscription = result?.source === 'subscription';
  const paidThrough = result?.subscription?.current_period_end ?? result?.subscription?.next_billing_at ?? null;
  const adsId = process.env.NEXT_PUBLIC_GOOGLE_ADS_CONVERSION_ID;

  return (
    <main className="flex min-h-screen items-center justify-center bg-white px-4 py-10 text-black">
      {adsId && <Script src={`https://www.googletagmanager.com/gtag/js?id=${adsId}`} strategy="afterInteractive" />}
      {adsId && <Script id="hostsuite-google-ads-tag" strategy="afterInteractive">{`
        window.dataLayer = window.dataLayer || [];
        function gtag(){dataLayer.push(arguments);}
        window.gtag = gtag;
        gtag('js', new Date());
        gtag('config', '${adsId}');
      `}</Script>}
      <section className="w-full max-w-xl rounded-2xl border border-[#E5E5E5] bg-white p-7 text-center shadow-sm sm:p-10">
        {paid ? <CheckCircle2 className="mx-auto h-12 w-12 text-emerald-600" /> : failed ? <XCircle className="mx-auto h-12 w-12 text-red-600" /> : <Clock3 className="mx-auto h-12 w-12 text-[#5D2A86]" />}
        <p className="mt-5 text-[10px] font-semibold uppercase tracking-[0.2em] text-[#5D2A86]">HostSuite purchase</p>
        <h1 className="mt-3 font-display text-3xl font-bold tracking-tight">
          {paid ? (isSubscription ? 'Your subscription is active.' : 'Thank you for your purchase!') : failed ? 'Payment was not completed.' : 'We are confirming your payment.'}
        </h1>
        {paid && result && <>
          <p className="mt-3 text-sm leading-7 text-[#555555]">{isSubscription ? result.planName : result.items.map((item) => item.name).join(', ') || 'Your HostSuite order'} · {formatNaira(result.amount)}</p>
          {isSubscription && <p className="mt-3 text-sm leading-6 text-[#555555]">{result.subscription?.auto_renew ? 'Automatic renewal is on. You can manage it from your billing dashboard.' : 'Automatic renewal is off. This payment covers the selected service period only.'}</p>}
          {!isSubscription && <p className="mt-3 text-sm leading-6 text-[#555555]">Your payment is confirmed. You can track your services and invoice from your HostSuite dashboard.</p>}
          {paidThrough && <p className="mt-3 text-xs text-[#777777]">Paid-through date: {new Date(paidThrough).toLocaleDateString()}</p>}
          {result.invoiceNumber && <p className="mt-3 text-xs text-[#777777]">Invoice: {result.invoiceNumber}</p>}
        </>}
        {pending && <p className="mt-3 text-sm leading-7 text-[#555555]">The payment provider has returned you to HostSuite. We are waiting for the verified payment update. Please don't pay again while this check is pending.</p>}
        {failed && <p className="mt-3 text-sm leading-7 text-[#555555]">No successful payment has been recorded for this order. You can check your billing page or try again.</p>}
        {error && <p role="alert" className="mt-4 text-sm text-red-700">{error}</p>}
        {pending && <Button onClick={() => void checkStatus()} disabled={checking} variant="outline" className="mt-6">
          {checking ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />} Check payment status
        </Button>}
        <div className="mt-7 flex flex-col justify-center gap-3 sm:flex-row">
          <Button asChild className="rounded-none bg-black text-white hover:bg-[#5D2A86]"><Link href="/portal/dashboard">Go to dashboard</Link></Button>
          <Button asChild variant="outline" className="rounded-none"><Link href="/portal/billing">View billing</Link></Button>
        </div>
        {reference && <p className="mt-5 break-all text-[11px] text-[#777777]">Reference: {reference}</p>}
      </section>
    </main>
  );
}

export default function CheckoutSuccessPage() {
  return <Suspense fallback={<div className="flex min-h-screen items-center justify-center"><Loader2 className="h-7 w-7 animate-spin" /></div>}><PurchaseConfirmation /></Suspense>;
}

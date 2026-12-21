'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, Loader2 } from 'lucide-react';
import { ServicePurchaseFlow } from '@/components/service-purchase-flow';

type Quote = {
  operation: string;
  amount: number | null;
  verified: boolean;
};
type Product = {
  id: string;
  name: string;
  description: string | null;
  product_type: string;
  billing_mode: string;
  currency: string;
  price: number;
  interval: string | null;
};
type QuoteResponse = {
  domain?: string;
  available?: boolean | null;
  purchaseReady?: boolean;
  message?: string;
  supplierQuotes?: Quote[];
  product?: Product;
  pricing?: { supplierCost: number; markupPct: number; retailPrice: number; quotedAt: string };
  error?: string;
};

function formatAmount(amount: number | null): string {
  return amount === null ? 'Not confirmed' : new Intl.NumberFormat('en-NG', {
    style: 'currency', currency: 'NGN', maximumFractionDigits: 2,
  }).format(amount);
}

export function DomainCheckoutGate({ domain, managementMode = 'self' }: { domain: string; managementMode?: 'self' | 'hostsuite' | 'help' }) {
  const [result, setResult] = useState<QuoteResponse | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const response = await fetch('/api/domains/checkout-quote?domain=' + encodeURIComponent(domain), { cache: 'no-store' });
        const data = await response.json() as QuoteResponse;
        if (!response.ok) throw new Error(data.error || 'We could not verify the registrar price.');
        if (active) setResult(data);
      } catch (error) {
        if (active) setResult({ message: error instanceof Error ? error.message : 'We could not verify the registrar price.' });
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => { active = false; };
  }, [domain]);

  if (result?.purchaseReady && result.product) {
    return <ServicePurchaseFlow service="domain" managementMode={managementMode} initialPlanId={result.product.id} initialDomain={domain} initialPrice={result.product.price} />;
  }

  return <main className="min-h-screen bg-background px-4 py-10 sm:px-6 lg:px-8"><div className="mx-auto max-w-2xl">
    <Link href="/domains" className="inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="h-4 w-4" /> Back to domain search</Link>
    <section className="mt-8 rounded-2xl border bg-card p-6 shadow-sm sm:p-8">
      <p className="text-sm font-medium text-primary">Domain registration</p>
      <h1 className="mt-2 break-all text-2xl font-bold">{domain}</h1>
      {loading ? <div className="mt-6 flex items-center gap-3 text-sm text-muted-foreground"><Loader2 className="h-5 w-5 animate-spin" /> Checking registry availability and live registrar prices…</div> : <>
        <p className="mt-4 text-sm text-muted-foreground">{result?.available === true ? 'RDAP reports that this domain appears to be available.' : result?.available === false ? 'This domain is already registered.' : 'Registry availability could not be confirmed.'}</p>
        {result?.supplierQuotes && <div className="mt-5 overflow-hidden rounded-xl border">
          {result.supplierQuotes.map((quote) => <div key={quote.operation} className="flex items-center justify-between gap-4 border-b px-4 py-3 text-sm last:border-b-0">
            <span className="capitalize text-muted-foreground">{quote.operation}</span>
            <span className="font-medium tabular-nums">{formatAmount(quote.amount)}</span>
          </div>)}
        </div>}
        <p role="status" className="mt-5 rounded-xl bg-muted/60 p-4 text-sm leading-6">{result?.message || 'The registrar could not confirm online registration for this domain yet.'}</p>
        <p className="mt-3 text-xs text-muted-foreground">No payment has been taken. Domain availability can change until registration is completed.</p>
      </>}
      <div className="mt-6"><Link href="/contact" className="text-sm font-medium text-primary underline underline-offset-4">Contact HostSuite about this domain</Link></div>
    </section>
  </div></main>;
}

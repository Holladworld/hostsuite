'use client';

import { useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ServicePurchaseFlow } from '@/components/service-purchase-flow';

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
  product?: Product;
  error?: string;
};

export function DomainCheckoutGate({ domain, managementMode = 'self' }: { domain: string; managementMode?: 'self' | 'hostsuite' | 'help' }) {
  const [result, setResult] = useState<QuoteResponse | null>(null);
  const [started, setStarted] = useState(false);
  const [loading, setLoading] = useState(false);

  async function proceedWithRegistration() {
    setStarted(true);
    setLoading(true);
    setResult(null);
    let latest: QuoteResponse = { domain, message: 'We could not confirm the domain right now. Please try again.' };

    // The search page already showed this domain as available. This final
    // confirmation protects the customer against a change before checkout.
    // Retry transient registry/supplier failures before showing an error.
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        const response = await fetch('/api/domains/checkout-quote?domain=' + encodeURIComponent(domain), { cache: 'no-store' });
        const data = await response.json() as QuoteResponse;
        latest = data;
        if (response.ok && data.purchaseReady && data.product) {
          setResult(data);
          setLoading(false);
          return;
        }
        if (response.ok && data.available === false) break;
      } catch {
        latest = { domain, message: 'We could not complete the confirmation just yet.' };
      }
      if (attempt < 2) await new Promise((resolve) => setTimeout(resolve, 900 * (attempt + 1)));
    }

    setResult(latest);
    setLoading(false);
  }

  if (result?.purchaseReady && result.product) {
    return <ServicePurchaseFlow service="domain" managementMode={managementMode} initialPlanId={result.product.id} initialDomain={domain} initialPrice={result.product.price} />;
  }

  return <main className="min-h-screen bg-background px-4 py-10 sm:px-6 lg:px-8"><div className="mx-auto max-w-2xl">
    <Link href="/domains" className="inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="h-4 w-4" /> Back to domain search</Link>
    <section className="mt-8 rounded-2xl border bg-card p-6 shadow-sm sm:p-8">
      <p className="text-sm font-medium text-primary">Domain registration</p>
      <h1 className="mt-2 break-all text-2xl font-bold">{domain}</h1>
      {!started ? <>
        <p className="mt-4 text-sm leading-6 text-muted-foreground">You've selected this domain. Continue when you're ready and we'll confirm its current availability and registration price before collecting your details.</p>
        <Button className="mt-6 w-full sm:w-auto" onClick={() => void proceedWithRegistration()}>Proceed with registration</Button>
      </> : loading ? <div role="status" className="mt-6 flex items-start gap-3 rounded-xl bg-muted/60 p-4 text-sm text-muted-foreground">
        <Loader2 className="mt-0.5 h-5 w-5 shrink-0 animate-spin" />
        <span><strong className="block font-medium text-foreground">Preparing your registration…</strong>Confirming the domain and its current registration price. This may take a few moments. Please wait.</span>
      </div> : <>
        <div className="mt-5 rounded-xl bg-muted/60 p-4 text-sm leading-6" role="status">
          {result?.available === false
            ? 'This domain is no longer available. Please return to the search results and choose another domain.'
            : result?.available === true
              ? 'We confirmed that the domain is available, but its registration price could not be confirmed right now.'
              : 'We could not confirm the domain just now. The registry may be temporarily unavailable.'}
          {result?.message && <p className="mt-2 text-muted-foreground">{result.message}</p>}
        </div>
        {result?.available !== false && <Button className="mt-6" onClick={() => void proceedWithRegistration()}>Try again</Button>}
        <p className="mt-3 text-xs text-muted-foreground">No payment has been taken. Your domain is not reserved until registration is completed.</p>
      </>}
    </section>
  </div></main>;
}

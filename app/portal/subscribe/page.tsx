'use client';

import { useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { ArrowLeft, Loader2, ShieldCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { supabase, useAuth } from '@/lib/supabase-client';
import { toast } from 'sonner';

type Product = { id: string; name: string; description: string | null; slug: string; currency: string; price: number; interval: string; metadata: Record<string, unknown> };

const money = (currency: string, price: number) => `${currency} ${Number(price).toLocaleString()}`;

export default function SubscribePage() {
  const params = useSearchParams();
  const router = useRouter();
  const { user, loading } = useAuth();
  const slug = params.get('product') ?? '';
  const [product, setProduct] = useState<Product | null>(null);
  const [loadingProduct, setLoadingProduct] = useState(true);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (loading) return;
    if (!user) {
      router.replace(`/portal?next=${encodeURIComponent(`/portal/subscribe?product=${slug}`)}`);
      return;
    }
    if (!slug) { setLoadingProduct(false); return; }
    void (async () => {
      const { data, error } = await supabase.from('billing_products')
        .select('id,name,description,slug,currency,price,interval,metadata')
        .eq('slug', slug).eq('active', true).eq('product_type', 'managed_service')
        .eq('billing_mode', 'subscription').maybeSingle();
      if (error) toast.error('We could not load this subscription.');
      setProduct(data as Product | null);
      setLoadingProduct(false);
    })();
  }, [loading, user, slug, router]);

  async function subscribe() {
    if (!product) return;
    setBusy(true);
    try {
      const response = await fetch('/api/billing/initialize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
        body: JSON.stringify({ productIds: [product.id] }),
      });
      const result = await response.json() as { authorizationUrl?: string; error?: string; invoiceNumber?: string };
      if (!response.ok || !result.authorizationUrl) throw new Error(result.error ?? 'Unable to create your invoice.');
      window.location.assign(result.authorizationUrl);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Unable to start subscription.');
      setBusy(false);
    }
  }

  if (loading || loadingProduct) return <div className="flex min-h-screen items-center justify-center"><Loader2 className="h-8 w-8 animate-spin text-primary" /></div>;

  return <main className="min-h-screen bg-background px-4 py-10 sm:px-6">
    <div className="mx-auto max-w-2xl">
      <Link href="/#pricing" className="inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="h-4 w-4" /> Back to pricing</Link>
      <Card className="mt-8">
        <CardHeader>
          <Badge className="w-fit">HostSuite subscription</Badge>
          <CardTitle className="text-2xl">Review your service</CardTitle>
          <CardDescription>We will create your invoice and take you to secure payment. Your service becomes active only after payment is confirmed.</CardDescription>
        </CardHeader>
        <CardContent>
          {!product ? <div className="rounded-xl border border-dashed p-5 text-sm text-muted-foreground">This subscription is not currently available. Please return to pricing and choose an active offer.</div> : <>
            <div className="rounded-xl border p-5">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div><h2 className="text-lg font-semibold">{product.name}</h2><p className="mt-1 text-sm text-muted-foreground">{product.description}</p></div>
                <p className="text-xl font-bold">{money(product.currency, product.price)}<span className="text-sm font-normal text-muted-foreground"> / {product.interval}</span></p>
              </div>
              {product.metadata.pricing_stage === 'launch' && <p className="mt-4 text-sm font-medium text-primary">Launch offer · One payment for the full year. No automatic renewal.</p>}
            </div>
            <div className="mt-5 flex items-start gap-3 text-sm text-muted-foreground"><ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-primary" /><p>An invoice is created for this order. Payment confirmation activates your subscription and adds it to your HostSuite dashboard.</p></div>
            <Button className="mt-6 w-full" onClick={() => void subscribe()} disabled={busy}>{busy ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" /> Preparing invoice…</> : 'Subscribe to this service'}</Button>
          </>}
        </CardContent>
      </Card>
    </div>
  </main>;
}

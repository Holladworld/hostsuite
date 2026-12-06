'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowRight, Check, Loader2, Server } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { SiteShell } from '@/components/site-shell';

type Product = {
  id: string;
  name: string;
  description: string | null;
  currency: string;
  price: number;
  billing_mode: string;
  interval?: string | null;
};

export function PublicHostingStorefront() {
  const [products, setProducts] = useState<Product[]>([]);
  const [message, setMessage] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const response = await fetch('/api/billing/catalog?service=hosting', { cache: 'no-store' });
        const result = await response.json() as { products?: Product[]; availabilityMessage?: string | null; error?: string };
        if (!response.ok) throw new Error(result.error ?? 'Hosting plans could not be loaded.');
        if (active) {
          setProducts(result.products ?? []);
          setMessage(result.availabilityMessage ?? '');
        }
      } catch (error) {
        if (active) setMessage(error instanceof Error ? error.message : 'Hosting plans could not be loaded.');
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => { active = false; };
  }, []);

  return (
    <SiteShell>
      <section className="bg-background">
        <div className="mx-auto max-w-7xl px-4 py-16 sm:px-6 sm:py-20 lg:px-8">
          <p className="text-xs font-bold uppercase tracking-[0.18em] text-primary">Web hosting</p>
          <div className="mt-5 grid gap-8 lg:grid-cols-[1.1fr_0.9fr] lg:items-end">
            <h1 className="max-w-3xl font-display text-4xl font-bold leading-[1.06] tracking-tight text-foreground sm:text-5xl lg:text-6xl">Hosting for the website you want to run.</h1>
            <div className="max-w-xl">
              <p className="text-base leading-7 text-muted-foreground">Choose a hosting plan, connect a domain you already own, and manage your service from one HostSuite account.</p>
              <p className="mt-3 text-sm leading-6 text-muted-foreground">You can compare plans before creating an account. Sign in only when you are ready to continue your order.</p>
            </div>
          </div>
        </div>
      </section>

      <section className="mx-auto max-w-7xl px-4 pb-16 sm:px-6 lg:px-8">
        <div className="mb-7 flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-primary text-primary-foreground"><Server className="h-5 w-5" /></div>
          <div><h2 className="text-2xl font-bold tracking-tight">Choose your hosting plan</h2><p className="mt-1 text-sm text-muted-foreground">Clear pricing. One account. Your hosting in your control.</p></div>
        </div>

        {loading ? (
          <div className="flex items-center gap-3 rounded-2xl border border-border p-8 text-sm text-muted-foreground"><Loader2 className="h-5 w-5 animate-spin" />Loading available hosting plans…</div>
        ) : products.length > 0 ? (
          <div className="grid gap-5 md:grid-cols-2 lg:grid-cols-3">
            {products.map((product) => (
              <article key={product.id} className="flex flex-col rounded-2xl border border-border bg-card p-6">
                <h3 className="text-xl font-bold">{product.name}</h3>
                <p className="mt-2 min-h-12 text-sm leading-6 text-muted-foreground">{product.description || 'Hosting for your website and business.'}</p>
                <p className="mt-6 text-3xl font-bold">{product.currency} {Number(product.price).toLocaleString()}<span className="text-sm font-normal text-muted-foreground">{product.billing_mode === 'subscription' ? ` / ${product.interval}` : ''}</span></p>
                <ul className="mt-5 flex-1 space-y-3 text-sm text-muted-foreground">
                  <li className="flex gap-2"><Check className="h-4 w-4 shrink-0 text-primary" />Managed through your HostSuite account</li>
                  <li className="flex gap-2"><Check className="h-4 w-4 shrink-0 text-primary" />Use a domain you already own</li>
                </ul>
                <Button asChild className="mt-7 w-full"><Link href={`/hosting/checkout?plan=${encodeURIComponent(product.id)}`}>Choose plan <ArrowRight className="ml-2 h-4 w-4" /></Link></Button>
              </article>
            ))}
          </div>
        ) : (
          <div className="rounded-2xl border border-border bg-card p-7 sm:p-9">
            <h3 className="text-xl font-bold">Hosting plans are being prepared</h3>
            <p className="mt-2 max-w-2xl text-sm leading-6 text-muted-foreground">{message || 'We are connecting and verifying the hosting packages before publishing prices. We will only show plans that are available to order and can be fulfilled.'}</p>
            <p className="mt-4 text-sm text-muted-foreground">No payment or WhatsApp enquiry is required here. Please check back once the verified plans are published.</p>
          </div>
        )}

        <div className="mt-10 border-t border-border pt-7">
          <p className="text-sm text-muted-foreground">Already have hosting somewhere else and want help with the website itself?</p>
          <Button asChild variant="outline" className="mt-3"><Link href="/#diagnostic">Get website support</Link></Button>
        </div>
      </section>
    </SiteShell>
  );
}

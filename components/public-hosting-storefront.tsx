'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowRight, Check, Loader2, Server, Globe2, Headset, SlidersHorizontal } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { SiteShell } from '@/components/site-shell';

type Resources = { diskGb: number; bandwidthGb: number; ftpAccounts: number; emailAccounts: number; databases: number; subdomains: number; addonDomains: number };
type Product = {
  id: string;
  name: string;
  description: string | null;
  currency: string;
  price: number;
  billing_mode: string;
  interval?: string | null;
  resources?: Resources;
  checkoutAvailable?: boolean;
  checkoutMessage?: string | null;
};

const resourceLabel = (value: number, singular: string, plural = singular + 's') =>
  `${value.toLocaleString()} ${value === 1 ? singular : plural}`;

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
            <h1 className="max-w-3xl font-display text-4xl font-bold leading-[1.06] tracking-tight text-foreground sm:text-5xl lg:text-6xl">A clear home for your business website.</h1>
            <div className="max-w-xl">
              <p className="text-base leading-7 text-muted-foreground">Choose a verified hosting package, connect a domain you already own, and keep your hosting order under your HostSuite account.</p>
              <p className="mt-3 text-sm leading-6 text-muted-foreground">Compare the actual package limits before you pay. No need to create an account just to view the plans.</p>
            </div>
          </div>
        </div>
      </section>

      <section className="mx-auto max-w-7xl px-4 pb-16 sm:px-6 lg:px-8">
        <div className="mb-7 flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-primary text-primary-foreground"><Server className="h-5 w-5" /></div>
          <div><h2 className="text-2xl font-bold tracking-tight">Choose your hosting plan</h2><p className="mt-1 text-sm text-muted-foreground">See what is included, compare the limits and choose what fits.</p></div>
        </div>

        {loading ? (
          <div className="flex items-center gap-3 rounded-2xl border border-border p-8 text-sm text-muted-foreground"><Loader2 className="h-5 w-5 animate-spin" />Loading available hosting plans…</div>
        ) : products.length > 0 ? (
          <div className="grid gap-5 md:grid-cols-2 lg:grid-cols-3">
            {products.map((product) => {
              const r = product.resources;
              const specs = r ? [
                resourceLabel(r.diskGb, 'GB storage'),
                resourceLabel(r.bandwidthGb, 'GB monthly bandwidth'),
                resourceLabel(r.ftpAccounts, 'FTP account'),
                resourceLabel(r.emailAccounts, 'email account'),
                resourceLabel(r.databases, 'database'),
                resourceLabel(r.subdomains, 'subdomain'),
                resourceLabel(r.addonDomains, 'addon domain'),
              ] : [];
              return (
                <article key={product.id} className="flex flex-col rounded-2xl border border-border bg-card p-6">
                  <h3 className="text-xl font-bold">{product.name}</h3>
                  <p className="mt-2 min-h-12 text-sm leading-6 text-muted-foreground">{product.description || 'Hosting for your website and business.'}</p>
                  <p className="mt-6 text-3xl font-bold">{product.currency} {Number(product.price).toLocaleString('en-NG')}<span className="text-sm font-normal text-muted-foreground"> / year</span></p>
                  <p className="mt-1 text-xs text-muted-foreground">One annual payment. Checkout fees, if applicable, are shown before payment.</p>
                  <div className="mt-5 flex-1 border-t border-border pt-4">
                    <p className="mb-3 text-xs font-semibold uppercase tracking-wide text-foreground">Package limits</p>
                    <ul className="space-y-3 text-sm text-muted-foreground">
                      {specs.map((spec) => <li key={spec} className="flex gap-2"><Check className="h-4 w-4 shrink-0 text-primary" />{spec}</li>)}
                    </ul>
                    <div className="mt-5 border-t border-border pt-4">
                      <p className="mb-3 text-xs font-semibold uppercase tracking-wide text-foreground">Included</p>
                      <ul className="space-y-3 text-sm text-muted-foreground">
                        <li className="flex gap-2"><Check className="h-4 w-4 shrink-0 text-primary" />cPanel control panel</li>
                        <li className="flex gap-2"><Check className="h-4 w-4 shrink-0 text-primary" />Hosting order managed through your HostSuite account</li>
                      </ul>
                    </div>
                  </div>
                  {product.checkoutAvailable === false ? <Button disabled className="mt-7 w-full">Temporarily unavailable</Button> : <Button asChild className="mt-7 w-full"><Link href={`/hosting/checkout?plan=${encodeURIComponent(product.id)}`}>Choose plan <ArrowRight className="ml-2 h-4 w-4" /></Link></Button>}
                </article>
              );
            })}
          </div>
        ) : (
          <div className="rounded-2xl border border-border bg-card p-7 sm:p-9">
            <h3 className="text-xl font-bold">Hosting plans are being prepared</h3>
            <p className="mt-2 max-w-2xl text-sm leading-6 text-muted-foreground">{message || 'We are connecting and verifying the hosting packages before publishing prices. We will only show plans that are available to order and can be fulfilled.'}</p>
            <p className="mt-4 text-sm text-muted-foreground">No payment or WhatsApp enquiry is required here. Please check back once the verified plans are published.</p>
          </div>
        )}

        <div className="mt-12 grid gap-4 border-t border-border pt-8 sm:grid-cols-3">
          <div className="rounded-xl bg-muted/40 p-5"><Globe2 className="h-5 w-5 text-primary" /><h3 className="mt-3 font-semibold">Keep your existing domain</h3><p className="mt-1 text-sm leading-6 text-muted-foreground">You do not have to buy a new domain to use a HostSuite hosting plan.</p></div>
          <div className="rounded-xl bg-muted/40 p-5"><SlidersHorizontal className="h-5 w-5 text-primary" /><h3 className="mt-3 font-semibold">Know your limits upfront</h3><p className="mt-1 text-sm leading-6 text-muted-foreground">Compare storage, bandwidth, email and database allowances before choosing.</p></div>
          <div className="rounded-xl bg-muted/40 p-5"><Headset className="h-5 w-5 text-primary" /><h3 className="mt-3 font-semibold">Help when you need it</h3><p className="mt-1 text-sm leading-6 text-muted-foreground">Need help with migration or a website issue? Start with a website assessment and agree the work before it begins.</p><Link href="/#diagnostic" className="mt-3 inline-flex text-sm font-semibold text-primary underline underline-offset-4">Get website support</Link></div>
        </div>
      </section>
    </SiteShell>
  );
}

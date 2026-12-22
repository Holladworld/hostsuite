'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, ArrowRight, Loader2, ShoppingBag } from 'lucide-react';
import { SiteShell } from '@/components/site-shell';
import { Button } from '@/components/ui/button';
import { formatNaira } from '@/lib/format';
import { toast } from 'sonner';

type Product = { id: string; active: boolean; availableForPurchase: boolean; name: string; description: string | null; price: number; currency: string; group: string; servicePeriod: string | null; includedInPlan: boolean; productType: string; setupKind: string | null; accountLimit: number | null };
type CartEntry = { productId: string; service: 'individual'; metadata: Record<string, unknown> };
const CART_KEY = 'hostsuite:commerce-cart';

const groupNames: Record<string, string> = {
  website_setup: 'Website setup & configuration',
  visibility: 'Website visibility & business setup',
  protection: 'Website protection & monitoring',
};

export default function IndividualServicesPage() {
  const [products, setProducts] = useState<Product[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [loadingProducts, setLoadingProducts] = useState(true);

  useEffect(() => {
    let active = true;
    fetch('/api/individual-services', { cache: 'no-store' })
      .then(async (response) => {
        const result = await response.json() as { products?: Product[]; error?: string };
        if (!response.ok) throw new Error(result.error || 'Unable to load services.');
        if (active) setProducts(result.products ?? []);
      })
      .catch((error) => toast.error(error instanceof Error ? error.message : 'Unable to load services.'))
      .finally(() => { if (active) setLoadingProducts(false); });
    return () => { active = false; };
  }, []);

  async function addToBasket(product: Product) {
    let configuration: Record<string, unknown> = {};
    if (product.productType === 'other') {
      const auditCanBeWithoutWebsite = product.name.toLowerCase().includes('audit') || product.name.toLowerCase().includes('business profile');
      const websiteInput = window.prompt(auditCanBeWithoutWebsite
        ? 'Enter your website URL (leave blank if you do not have a live website yet):'
        : 'Enter the website URL this service will apply to:');
      if (!websiteInput?.trim() && !auditCanBeWithoutWebsite) {
        toast.error('Enter the website address this service will apply to.');
        return;
      }
      if (websiteInput?.trim()) {
        const websiteUrl = websiteInput.trim().startsWith('http://') || websiteInput.trim().startsWith('https://') ? websiteInput.trim() : 'https://' + websiteInput.trim();
        try { configuration.websiteUrl = new URL(websiteUrl).toString(); }
        catch { toast.error('Enter a valid website address.'); return; }
      }
      if (product.name.toLowerCase().includes('business profile')) {
        if (!window.confirm('Confirm that your business has in-person customer contact and is eligible for a Google Business Profile under Google’s guidelines.')) return;
        const businessName = window.prompt('Enter your business name:');
        const businessLocation = window.prompt('Enter your business address or service area:');
        if (!businessName?.trim() || !businessLocation?.trim()) return;
        configuration.businessName = businessName.trim();
        configuration.businessLocation = businessLocation.trim();
      }
    }
    if (product.productType === 'managed_service') {
      const domainInput = window.prompt('Enter the domain for this setup (for example, yourbusiness.com):');
      if (!domainInput?.trim()) return;
      const domain = domainInput.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/$/, '');
      configuration = { domain };
      if (product.setupKind === 'email_setup') {
        const addressesInput = window.prompt('Enter the email addresses to set up, separated by commas:');
        if (!addressesInput?.trim()) return;
        const emailAddresses = addressesInput.split(/[,;\n]+/).map((value) => value.trim().toLowerCase()).filter(Boolean);
        if (!emailAddresses.length || (product.accountLimit && emailAddresses.length > product.accountLimit)) {
          toast.error('The number of email addresses must fit the selected setup option.');
          return;
        }
        configuration.emailAddresses = emailAddresses;
      }
    }
    setBusy(product.id);
    try {
      const stored = JSON.parse(sessionStorage.getItem(CART_KEY) || '[]') as unknown;
      const current = Array.isArray(stored) ? stored.filter((entry): entry is CartEntry =>
        Boolean(entry && typeof entry === 'object' &&
          typeof (entry as CartEntry).productId === 'string' &&
          ['domain', 'hosting', 'email', 'website', 'individual'].includes((entry as CartEntry).service) &&
          (entry as CartEntry).metadata && typeof (entry as CartEntry).metadata === 'object' &&
          !Array.isArray((entry as CartEntry).metadata))
      ) : [];
      if (current.some((entry) => entry.productId === product.id)) {
        toast.info('This service is already in your basket.');
        return;
      }
      const next = [...current, { productId: product.id, service: 'individual' as const, metadata: configuration }];
      sessionStorage.setItem(CART_KEY, JSON.stringify(next));
      window.dispatchEvent(new Event('hostsuite:cart-updated'));
      toast.success('Added to your basket.');
    } catch {
      toast.error('We could not add this service to your basket. Please try again.');
    } finally {
      setBusy(null);
    }
  }

  const grouped = ['website_setup', 'visibility', 'protection'].map((group) => ({ group, items: products.filter((product) => product.group === group) })).filter((entry) => entry.items.length > 0);

  return <SiteShell><main className="min-h-screen bg-background px-4 py-12 sm:px-6 lg:px-8"><div className="mx-auto max-w-6xl">
    <Link href="/" className="inline-flex items-center gap-2 text-sm text-muted-foreground"><ArrowLeft className="h-4 w-4" />Home</Link>
    <div className="mt-8 max-w-3xl"><p className="text-xs font-semibold uppercase tracking-[0.18em] text-primary">HostSuite individual services</p><h1 className="mt-3 font-display text-4xl font-bold tracking-tight sm:text-5xl">The help you need, without a subscription.</h1><p className="mt-4 text-base leading-7 text-muted-foreground">Browse one-time setups and defined service periods. Services still being prepared are shown as coming soon and cannot be purchased until fulfilment is ready.</p></div>
    <div className="mt-6"><Link href="/checkout" className="text-sm font-semibold text-primary underline underline-offset-4">View basket</Link></div>
    {loadingProducts ? <div className="flex justify-center py-16"><Loader2 className="h-7 w-7 animate-spin" /></div> : grouped.length === 0 ? <div className="mt-10 rounded-xl border border-dashed p-10 text-center text-sm text-muted-foreground">Individual services are being prepared. Please check back shortly.</div> : <div className="mt-10 space-y-12">{grouped.map(({ group, items }) => <section key={group}><h2 className="font-display text-2xl font-semibold">{groupNames[group] ?? group}</h2><div className="mt-4 grid gap-4 md:grid-cols-2">{items.map((product) => <article key={product.id} className="flex flex-col justify-between rounded-2xl border border-border bg-card p-5 sm:p-6"><div><h3 className="text-lg font-semibold">{product.name}</h3><p className="mt-2 text-sm leading-6 text-muted-foreground">{product.description}</p>{product.servicePeriod && <p className="mt-2 text-xs text-muted-foreground">Service period: {(product.servicePeriod === 'one_month' ? '1 month' : product.servicePeriod === 'one_year' ? '1 year' : product.servicePeriod.replaceAll('_', ' '))}</p>}</div><div className="mt-6 flex flex-wrap items-center justify-between gap-3">{product.includedInPlan ? <span className="rounded-full border border-primary/20 bg-primary/5 px-3 py-2 text-xs font-semibold text-primary">Included in your plan</span> : <><div><p className="font-display text-2xl font-semibold">{formatNaira(product.price)}{product.servicePeriod && <span className="ml-1 text-xs font-normal text-muted-foreground">per service period</span>}</p>{!product.availableForPurchase && <p className="mt-1 text-xs font-medium text-amber-700">Coming soon — fulfilment setup in progress</p>}</div><Button onClick={() => void addToBasket(product)} disabled={busy !== null || !product.availableForPurchase} className="gap-2">{busy === product.id ? <Loader2 className="h-4 w-4 animate-spin" /> : product.availableForPurchase ? <ShoppingBag className="h-4 w-4" /> : null}{product.availableForPurchase ? <>Add to basket <ArrowRight className="h-4 w-4" /></> : 'Not available yet'}</Button></>}</div></article>)}</div></section>)}</div>}
    <p className="mt-10 text-xs leading-5 text-muted-foreground">Some services require your website address, platform access or business details after payment. Third-party platform eligibility and verification decisions are outside HostSuite's control. Services already included in an active subscription should not be purchased separately.</p>
  </div></main></SiteShell>;
}

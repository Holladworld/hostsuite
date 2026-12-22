'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { ArrowLeft, Loader2, ShoppingCart, Trash2 } from 'lucide-react';
import { SiteShell } from '@/components/site-shell';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/lib/supabase-client';
import { toast } from 'sonner';
import { calculateCheckoutFee, type CheckoutFeeRule } from '@/lib/billing/checkout-fee';

type Service = 'domain' | 'hosting' | 'email' | 'website' | 'individual';
type CartEntry = { productId: string; service: Service; metadata: Record<string, unknown> };
type Product = { id: string; name: string; description: string | null; product_type: string; billing_mode: string; currency: string; price: number; interval?: string | null; checkoutAvailable?: boolean; availableForPurchase?: boolean; includedInPlan?: boolean };

const CART_KEY = 'hostsuite:commerce-cart';
const services: Service[] = ['domain', 'hosting', 'email', 'website', 'individual'];

function readCart(): CartEntry[] {
  try {
    const value = JSON.parse(sessionStorage.getItem(CART_KEY) || '[]');
    if (!Array.isArray(value)) return [];
    return value.filter((item): item is CartEntry =>
      item && typeof item.productId === 'string' &&
      services.includes(item.service) &&
      item.metadata && typeof item.metadata === 'object' && !Array.isArray(item.metadata)
    );
  } catch { return []; }
}
function entryPrice(item: CartEntry, product: Product): number {
  const quoted = Number(item.metadata.expectedDomainPrice);
  return item.service === 'domain' && Number.isFinite(quoted) && quoted > 0 ? quoted : Number(product.price);
}

export function CommerceCart() {
  const router = useRouter();
  const { user, loading: authLoading } = useAuth();
  const [entries, setEntries] = useState<CartEntry[]>([]);
  const [products, setProducts] = useState<Record<string, Product>>({});
  const [loading, setLoading] = useState(true);
  const [catalogError, setCatalogError] = useState('');
  const [checkoutFeeRule, setCheckoutFeeRule] = useState<CheckoutFeeRule | null>(null);
  const [paymentProviders, setPaymentProviders] = useState<Array<'paystack' | 'flutterwave'>>([]);
  const [paymentProvider, setPaymentProvider] = useState<'paystack' | 'flutterwave'>('paystack');
  const [busy, setBusy] = useState(false);
  const idempotencyKey = useRef<{ fingerprint: string; key: string } | null>(null);

  useEffect(() => {
    const initial = readCart();
    setEntries(initial);
    if (!initial.length) { setLoading(false); return; }
    void (async () => {
      try {
        const categories = Array.from(new Set(initial.map((item) => item.service)));
        const results = await Promise.all(categories.map(async (service) => {
          if (service === 'individual') {
            const [individualResponse, feeResponse] = await Promise.all([
              fetch('/api/individual-services', { cache: 'no-store' }),
              fetch('/api/billing/catalog?service=website', { cache: 'no-store' }),
            ]);
            const result = await individualResponse.json() as { products?: Array<{ id: string; name: string; description: string | null; price: number; currency: string; productType: string; availableForPurchase?: boolean; includedInPlan?: boolean }>; paymentProviders?: Array<'paystack' | 'flutterwave'>; error?: string };
            const feeResult = await feeResponse.json() as { checkoutFee?: CheckoutFeeRule; error?: string };
            if (!individualResponse.ok) throw new Error(result.error || 'The individual services catalogue could not be checked.');
            if (!feeResponse.ok) throw new Error(feeResult.error || 'The checkout fee could not be checked.');
            return {
              products: (result.products ?? []).map((product) => ({ ...product, product_type: product.productType, billing_mode: 'one_time', checkoutAvailable: product.availableForPurchase })),
              checkoutFee: feeResult.checkoutFee ?? null,
              paymentProviders: result.paymentProviders ?? [],
            };
          }
          const response = await fetch(`/api/billing/catalog?service=${encodeURIComponent(service)}`, { cache: 'no-store' });
          const result = await response.json() as { products?: Product[]; hostingOptions?: Product[]; setupOptions?: Product[]; checkoutFee?: CheckoutFeeRule; paymentProviders?: Array<'paystack' | 'flutterwave'>; error?: string };
          if (!response.ok) throw new Error(result.error || 'The catalogue could not be checked.');
          return { products: [...(result.products ?? []), ...(result.hostingOptions ?? []), ...(result.setupOptions ?? [])], checkoutFee: result.checkoutFee ?? null, paymentProviders: result.paymentProviders ?? [] };
        }));
        const available = results.reduce<Record<string, Product>>((catalogue, result) => {
          for (const product of result.products as Product[]) catalogue[product.id] = product;
          return catalogue;
        }, {});
        setProducts(available);
        setCheckoutFeeRule(results.find((result) => result.checkoutFee)?.checkoutFee ?? null);
        const availablePaymentProviders = Array.from(new Set(results.flatMap((result) => result.paymentProviders)));
        setPaymentProviders(availablePaymentProviders);
        if (availablePaymentProviders.length) setPaymentProvider(availablePaymentProviders[0]);
        if (initial.some((item) => !available[item.productId] || available[item.productId]?.checkoutAvailable === false || available[item.productId]?.availableForPurchase === false || available[item.productId]?.includedInPlan === true)) {
          setCatalogError('One or more items are no longer available for online checkout. Remove them or return to the catalogue.');
        }
      } catch (error) {
        setCatalogError(error instanceof Error ? error.message : 'We could not verify your cart.');
      } finally { setLoading(false); }
    })();
  }, []);

  const total = useMemo(() => entries.reduce((sum, item) => {
    const product = products[item.productId];
    return sum + (product ? entryPrice(item, product) : 0);
  }, 0), [entries, products]);
  const currency = useMemo(() => entries.length ? products[entries[0].productId]?.currency ?? 'NGN' : 'NGN', [entries, products]);
  const checkoutFeeAmount = useMemo(() => calculateCheckoutFee(total, checkoutFeeRule), [total, checkoutFeeRule]);
  const payableTotal = total + checkoutFeeAmount;
  const formatCurrency = (amount: number) => new Intl.NumberFormat('en-NG', { style: 'currency', currency, maximumFractionDigits: 2 }).format(amount);
  const canCheckout = entries.length > 0 && entries.every((item) => {
    const product = products[item.productId];
    return product !== undefined && product.checkoutAvailable !== false && product.availableForPurchase !== false && product.includedInPlan !== true;
  }) && entries.every((item) => products[item.productId]?.currency === currency);

  function persist(next: CartEntry[]) {
    setEntries(next);
    sessionStorage.setItem(CART_KEY, JSON.stringify(next));
    window.dispatchEvent(new Event('hostsuite:cart-updated'));
    setCatalogError('');
  }
  function remove(productId: string) {
    persist(entries.filter((item) => item.productId !== productId));
  }

  async function checkout() {
    if (!user) { router.push(`/portal?next=${encodeURIComponent('/checkout')}`); return; }
    if (!canCheckout) return;
    setBusy(true);
    try {
      const payload = {
        productIds: entries.map((item) => item.productId),
        metadata: Object.fromEntries(entries.map((item) => [item.productId, item.metadata])),
        paymentProvider,
      };
      const fingerprint = JSON.stringify(payload);
      if (!idempotencyKey.current || idempotencyKey.current.fingerprint !== fingerprint) {
        idempotencyKey.current = { fingerprint, key: crypto.randomUUID() };
      }
      const response = await fetch('/api/billing/initialize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'idempotency-key': idempotencyKey.current.key },
        body: JSON.stringify(payload),
      });
      const result = await response.json() as { authorizationUrl?: string; error?: string };
      if (!response.ok || !result.authorizationUrl) throw new Error(result.error || 'Unable to start payment.');
      sessionStorage.removeItem(CART_KEY);
      window.dispatchEvent(new Event('hostsuite:cart-updated'));
      window.location.assign(result.authorizationUrl);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Unable to start payment.');
      setBusy(false);
    }
  }

  return (
    <SiteShell>
      <main className="mx-auto min-h-[65vh] max-w-5xl px-4 py-10 sm:px-6 lg:px-8">
        <div className="flex flex-wrap items-center gap-5"><Link href="/hosting" className="inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="h-4 w-4" /> Browse hosting</Link><Link href="/domains" className="text-sm text-muted-foreground underline underline-offset-4 hover:text-foreground">Find a domain</Link></div>
        <div className="mt-7 flex items-center gap-3"><div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-primary text-primary-foreground"><ShoppingCart className="h-6 w-6" /></div><div><h1 className="font-display text-3xl font-bold tracking-tight">Your basket</h1><p className="mt-1 text-sm text-muted-foreground">Choose what you need. Pay for the items together or purchase services separately.</p></div></div>
        {loading ? <div className="mt-8 flex items-center gap-3 rounded-2xl border p-7 text-sm text-muted-foreground"><Loader2 className="h-5 w-5 animate-spin" />Checking your selected services…</div> : entries.length === 0 ? <div className="mt-8 rounded-2xl border border-dashed p-8"><h2 className="text-lg font-semibold">Your basket is empty</h2><p className="mt-2 text-sm text-muted-foreground">Browse domains, hosting or individual services and add what you need.</p><div className="mt-5 flex flex-wrap gap-3"><Button asChild><Link href="/domains">Find a domain</Link></Button><Button asChild variant="outline"><Link href="/hosting">Browse hosting</Link></Button><Button asChild variant="outline"><Link href="/individual-services">Individual services</Link></Button></div></div> : <>
          {catalogError && <p role="alert" className="mt-6 rounded-xl border border-amber-500/30 bg-amber-500/5 p-4 text-sm text-amber-800">{catalogError}</p>}
          <div className="mt-7 divide-y rounded-2xl border">
            {entries.map((item) => {
              const product = products[item.productId];
              return <div key={item.productId} className="flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between">
                <div><p className="font-semibold">{product?.name ?? 'Unavailable product'}</p><p className="mt-1 text-xs uppercase tracking-wide text-muted-foreground">{item.service === 'individual' ? 'Individual service' : item.service}</p>{product?.description && <p className="mt-1 text-sm text-muted-foreground">{product.description}</p>}{typeof item.metadata.domain === 'string' && <p className="mt-1 text-sm text-muted-foreground">Domain: {item.metadata.domain}</p>}{typeof item.metadata.requestedDomain === 'string' && <p className="mt-1 text-sm text-muted-foreground">Requested domain: {item.metadata.requestedDomain}</p>}{typeof item.metadata.websiteUrl === 'string' && <p className="mt-1 text-sm text-muted-foreground">Website: {item.metadata.websiteUrl}</p>}{typeof item.metadata.businessName === 'string' && <p className="mt-1 text-sm text-muted-foreground">Business: {item.metadata.businessName}</p>}{typeof item.metadata.businessLocation === 'string' && <p className="mt-1 text-sm text-muted-foreground">Location: {item.metadata.businessLocation}</p>}{Array.isArray(item.metadata.emailAddresses) && <p className="mt-1 text-sm text-muted-foreground">Email accounts: {item.metadata.emailAddresses.join(', ')}</p>}</div>
                <div className="flex items-center justify-between gap-4 sm:justify-end"><strong>{product ? formatCurrency(entryPrice(item, product)) : 'Unavailable'}</strong><Button size="sm" variant="ghost" onClick={() => remove(item.productId)} aria-label="Remove item"><Trash2 className="h-4 w-4" /></Button></div>
              </div>;
            })}
          </div>
          <div className="mt-6 ml-auto max-w-md rounded-2xl border p-5">
            <div className="flex items-center justify-between text-sm"><span className="text-muted-foreground">Items</span><strong>{entries.length}</strong></div>
            <div className="mt-3 flex items-center justify-between border-t pt-4 text-sm"><span className="text-muted-foreground">Service subtotal</span><strong>{formatCurrency(total)}</strong></div>
            <div className="mt-2 flex items-center justify-between text-sm"><span className="text-muted-foreground">Checkout fee ({checkoutFeeRule?.percentageFee ?? 0}%)</span><strong>{formatCurrency(checkoutFeeAmount)}</strong></div>
            <div className="mt-3 flex items-center justify-between border-t pt-4"><span className="font-semibold">Total payable</span><strong className="text-2xl">{formatCurrency(payableTotal)}</strong></div>
            <p className="mt-3 text-xs leading-5 text-muted-foreground">The checkout fee is shown separately. HostSuite recalculates the fee and total on the server before payment. One combined checkout creates one invoice and one payment.</p>
            <div className="mt-5"><p className="text-sm font-semibold">Choose payment method</p><div className="mt-3 grid gap-3 sm:grid-cols-2">{paymentProviders.map((provider) => <button key={provider} type="button" onClick={() => setPaymentProvider(provider)} className={`rounded-xl border p-4 text-left transition ${paymentProvider === provider ? 'border-primary ring-2 ring-primary/20' : 'border-border hover:border-primary/40'}`}><span className="font-semibold">{provider === 'paystack' ? 'Paystack' : 'Flutterwave'}</span><span className="mt-1 block text-xs text-muted-foreground">{paymentProvider === provider ? 'Selected' : 'Choose this method'}</span></button>)}</div>{paymentProviders.length === 0 && <p className="mt-2 text-sm text-muted-foreground">Online payment is temporarily unavailable. Please try again later.</p>}</div>
            <Button className="mt-5 w-full" onClick={() => void checkout()} disabled={busy || !canCheckout || authLoading || paymentProviders.length === 0}>{busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}{user ? 'Pay for all items' : 'Sign in to continue'}</Button>
            <Button className="mt-2 w-full" variant="outline" onClick={() => { persist([]); }}>Clear basket</Button>
          </div>
        </>}
      </main>
    </SiteShell>
  );
}

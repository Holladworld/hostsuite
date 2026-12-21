'use client';

import { useCallback, useEffect, useState } from 'react';
import { Loader2, RefreshCw, Save } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { toast } from 'sonner';

type Product = {
  id: string;
  name: string;
  description: string | null;
  price: number;
  currency: string;
  active: boolean;
  metadata: Record<string, unknown> | null;
};

export function IndividualServiceCataloguePanel() {
  const [products, setProducts] = useState<Product[]>([]);
  const [prices, setPrices] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const response = await fetch('/api/admin/billing/catalogue', { cache: 'no-store' });
      const result = await response.json() as { products?: Product[]; error?: string };
      if (!response.ok) throw new Error(result.error || 'Unable to load catalogue.');
      setProducts(result.products ?? []);
      setPrices(Object.fromEntries((result.products ?? []).map((product) => [product.id, String(product.price)])));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Unable to load catalogue.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  async function save(product: Product, active = product.active) {
    const price = Number(prices[product.id]);
    if (!Number.isFinite(price) || price <= 0) {
      toast.error('Enter a valid price.');
      return;
    }
    setSaving(product.id);
    try {
      const response = await fetch('/api/admin/billing/catalogue', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: product.id, price, active }),
      });
      const result = await response.json() as { product?: { price: number; active: boolean }; error?: string };
      if (!response.ok || !result.product) throw new Error(result.error || 'Unable to save catalogue item.');
      setProducts((current) => current.map((item) => item.id === product.id
        ? { ...item, price: result.product!.price, active: result.product!.active }
        : item));
      toast.success('Catalogue item updated.');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Unable to save catalogue item.');
    } finally {
      setSaving(null);
    }
  }

  return (
    <section className="mt-6 space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h3 className="font-display text-xl font-semibold">Individual services catalogue</h3>
          <p className="mt-1 text-sm text-muted-foreground">Manage public prices and purchase availability. Provider-dependent items remain blocked until fulfilment is verified.</p>
        </div>
        <Button type="button" variant="outline" size="sm" onClick={() => void load()} disabled={loading}>
          <RefreshCw className={loading ? 'mr-2 h-4 w-4 animate-spin' : 'mr-2 h-4 w-4'} />Refresh
        </Button>
      </div>
      {loading ? (
        <div className="flex justify-center p-10"><Loader2 className="h-6 w-6 animate-spin" /></div>
      ) : products.length === 0 ? (
        <p className="rounded-xl border border-dashed p-8 text-center text-sm text-muted-foreground">No individual catalogue products configured.</p>
      ) : (
        <div className="overflow-hidden rounded-xl border bg-card">
          <div className="divide-y">
            {products.map((product) => (
              <div key={product.id} className="grid gap-3 p-4 sm:grid-cols-[minmax(0,1fr)_150px_auto] sm:items-center">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="font-medium">{product.name}</p>
                    <Badge variant={product.active ? 'default' : 'outline'}>{product.active ? 'Available' : 'Not for sale'}</Badge>
                  </div>
                  <p className="mt-1 text-xs leading-5 text-muted-foreground">{product.description}</p>
                  {typeof product.metadata?.admin_note === 'string' && <p className="mt-1 text-xs text-amber-700">{product.metadata.admin_note}</p>}
                </div>
                <Input
                  aria-label={product.name + ' price'}
                  inputMode="numeric"
                  value={prices[product.id] ?? ''}
                  onChange={(event) => setPrices((current) => ({ ...current, [product.id]: event.target.value }))}
                />
                <div className="flex gap-2">
                  <Button type="button" size="sm" variant="outline" disabled={saving !== null} onClick={() => void save(product)}>
                    {saving === product.id ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
                    Save price
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant={product.active ? 'destructive' : 'default'}
                    disabled={saving !== null || (product.metadata?.fulfilment === 'provider_unverified' && !product.active)}
                    onClick={() => void save(product, !product.active)}
                  >
                    {product.active ? 'Disable' : 'Enable'}
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}

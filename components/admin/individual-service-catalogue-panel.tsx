'use client';

import { useCallback, useEffect, useState } from 'react';
import { Loader2, RefreshCw, Save } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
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
  const [drafts, setDrafts] = useState<Record<string, { name: string; description: string; price: string }>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const response = await fetch('/api/admin/billing/catalogue', { cache: 'no-store' });
      const result = await response.json() as { products?: Product[]; error?: string };
      if (!response.ok) throw new Error(result.error || 'Unable to load catalogue.');
      const items = result.products ?? [];
      setProducts(items);
      setDrafts(Object.fromEntries(items.map((product) => [product.id, {
        name: product.name,
        description: product.description ?? '',
        price: String(product.price),
      }])));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Unable to load catalogue.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  function updateDraft(id: string, patch: Partial<{ name: string; description: string; price: string }>) {
    setDrafts((current) => ({ ...current, [id]: { ...current[id], ...patch } }));
  }

  async function save(product: Product, active = product.active) {
    const draft = drafts[product.id];
    const price = Number(draft?.price);
    if (!draft?.name.trim() || !Number.isFinite(price) || price <= 0) {
      toast.error('Enter a service name and a valid price.');
      return;
    }
    setSaving(product.id);
    try {
      const response = await fetch('/api/admin/billing/catalogue', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: product.id,
          name: draft.name.trim(),
          description: draft.description.trim(),
          price,
          active,
        }),
      });
      const result = await response.json() as { product?: Product; error?: string };
      if (!response.ok || !result.product) throw new Error(result.error || 'Unable to save catalogue item.');
      setProducts((current) => current.map((item) => item.id === product.id ? { ...item, ...result.product } : item));
      setDrafts((current) => ({ ...current, [product.id]: {
        name: result.product!.name,
        description: result.product!.description ?? '',
        price: String(result.product!.price),
      } }));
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
          <p className="mt-1 text-sm text-muted-foreground">Edit customer-facing names, descriptions and prices, and control purchase availability. Product type, billing rules and fulfilment safeguards stay protected.</p>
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
        <div className="space-y-4">
          {products.map((product) => {
            const draft = drafts[product.id] ?? { name: product.name, description: product.description ?? '', price: String(product.price) };
            const isSaving = saving === product.id;
            return (
              <div key={product.id} className="rounded-xl border bg-card p-4">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-sm font-semibold">{product.name}</p>
                    <Badge variant={product.active ? 'default' : 'outline'}>{product.active ? 'Available' : 'Not for sale'}</Badge>
                  </div>
                  {typeof product.metadata?.admin_note === 'string' && <p className="text-xs text-amber-700">{product.metadata.admin_note}</p>}
                </div>
                <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)_160px]">
                  <label className="space-y-1.5 text-xs font-medium text-muted-foreground">
                    Customer-facing service name
                    <Input value={draft.name} maxLength={120} onChange={(event) => updateDraft(product.id, { name: event.target.value })} />
                  </label>
                  <label className="space-y-1.5 text-xs font-medium text-muted-foreground">
                    Customer-facing description
                    <Textarea value={draft.description} rows={3} maxLength={1200} onChange={(event) => updateDraft(product.id, { description: event.target.value })} />
                  </label>
                  <label className="space-y-1.5 text-xs font-medium text-muted-foreground">
                    Price (NGN)
                    <Input aria-label={product.name + ' price'} inputMode="numeric" value={draft.price} onChange={(event) => updateDraft(product.id, { price: event.target.value })} />
                  </label>
                </div>
                <div className="mt-3 flex flex-wrap justify-end gap-2">
                  <Button type="button" size="sm" variant="outline" disabled={saving !== null} onClick={() => void save(product)}>
                    {isSaving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
                    Save changes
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
            );
          })}
        </div>
      )}
    </section>
  );
}

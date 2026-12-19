'use client';

import { useCallback, useEffect, useState } from 'react';
import { RefreshCw, Save, Loader2, CircleAlert, CheckCircle2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { toast } from 'sonner';

type DomainPrice = {
  id: string; name: string; slug: string; active: boolean; retailPrice: number;
  supplierCost: number; markupPct: number; tld: string;
  liveSupplierCost: number | null; quoteStatus: 'live' | 'unavailable'; quoteMessage: string | null;
};

const money = (value: number) => `₦${Math.round(value).toLocaleString('en-NG')}`;
const retail = (cost: number, markup: number) => Math.round((cost * (1 + markup / 100)) / 100) * 100;

export function DomainPricingPanel() {
  const [products, setProducts] = useState<DomainPrice[]>([]);
  const [drafts, setDrafts] = useState<Record<string, { supplierCost: string; markupPct: string }>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const response = await fetch('/api/admin/billing/domain-pricing', { cache: 'no-store' });
      const result = await response.json() as { products?: DomainPrice[]; error?: string };
      if (!response.ok) throw new Error(result.error || 'Unable to load domain prices.');
      setProducts(result.products ?? []);
      setDrafts(Object.fromEntries((result.products ?? []).map((p) => [p.id, {
        supplierCost: String(p.liveSupplierCost ?? p.supplierCost),
        markupPct: String(p.markupPct),
      }])));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Unable to load domain prices.');
    } finally { setLoading(false); }
  }, []);

  useEffect(() => { void load(); }, [load]);

  async function save(product: DomainPrice) {
    const draft = drafts[product.id];
    const supplierCost = Number(draft?.supplierCost);
    const markupPct = Number(draft?.markupPct);
    if (!Number.isFinite(supplierCost) || supplierCost <= 0 || !Number.isFinite(markupPct) || markupPct < 0 || markupPct > 500) {
      toast.error('Enter a valid supplier cost and markup between 0% and 500%.');
      return;
    }
    setSaving(product.id);
    try {
      const response = await fetch('/api/admin/billing/domain-pricing', {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ productId: product.id, supplierCost, markupPct }),
      });
      const result = await response.json() as { error?: string; retailPrice?: number };
      if (!response.ok) throw new Error(result.error || 'Unable to save pricing.');
      toast.success(`Pricing saved. New retail price: ${money(result.retailPrice ?? 0)}`);
      await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Unable to save pricing.');
    } finally { setSaving(null); }
  }

  if (loading) return <div className="flex justify-center py-10"><Loader2 className="h-6 w-6 animate-spin text-primary" /></div>;

  return <Card className="mt-6">
    <CardHeader className="flex flex-row items-center justify-between gap-3">
      <div><CardTitle>Domain supplier pricing &amp; margins</CardTitle><p className="mt-1 text-sm text-muted-foreground">Set a separate markup for every extension. Live supplier quotes are prefilled when the provider API responds.</p></div>
      <Button variant="outline" size="sm" onClick={() => void load()}><RefreshCw className="mr-2 h-4 w-4" /> Refresh</Button>
    </CardHeader>
    <CardContent className="space-y-4">
      {products.map((product) => {
        const draft = drafts[product.id] ?? { supplierCost: String(product.supplierCost), markupPct: String(product.markupPct) };
        const cost = Number(draft.supplierCost);
        const markup = Number(draft.markupPct);
        const estimate = Number.isFinite(cost) && Number.isFinite(markup) ? retail(cost, markup) : 0;
        return <div key={product.id} className="rounded-xl border p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div><p className="font-semibold">{product.name}</p><p className="text-xs text-muted-foreground">{product.tld} · {product.active ? 'Active' : 'Inactive'}</p></div>
            <div className="flex items-center gap-1.5 text-xs">{product.quoteStatus === 'live' ? <><CheckCircle2 className="h-4 w-4 text-success" /> Live supplier quote</> : <><CircleAlert className="h-4 w-4 text-warning" /> Saved supplier cost</>}</div>
          </div>
          <div className="mt-4 grid gap-3 sm:grid-cols-3">
            <div><Label>Supplier cost (₦)</Label><Input className="mt-1" type="number" min="1" value={draft.supplierCost} onChange={(e) => setDrafts((old) => ({ ...old, [product.id]: { ...draft, supplierCost: e.target.value } }))} /></div>
            <div><Label>Markup (%)</Label><Input className="mt-1" type="number" min="0" max="500" step="0.1" value={draft.markupPct} onChange={(e) => setDrafts((old) => ({ ...old, [product.id]: { ...draft, markupPct: e.target.value } }))} /></div>
            <div><Label>Calculated retail price</Label><div className="mt-1 flex h-10 items-center rounded-md border bg-muted/40 px-3 font-semibold">{money(estimate)}</div></div>
          </div>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-muted-foreground">Current catalogue price: {money(product.retailPrice)} · Rounded to nearest ₦100</p>
            <Button size="sm" onClick={() => void save(product)} disabled={saving !== null}>{saving === product.id ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}Save pricing</Button>
          </div>
        </div>;
      })}
      {products.length === 0 && <p className="py-6 text-center text-sm text-muted-foreground">No domain products are configured.</p>}
      <p className="text-xs text-muted-foreground">A failed live quote never overwrites your saved supplier cost or customer price. Saving updates the catalogue price used by domain search and checkout.</p>
    </CardContent>
  </Card>;
}

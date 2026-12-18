'use client';

import { useEffect, useState } from 'react';
import { Loader2, RefreshCw, Save, Server } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { toast } from 'sonner';

type Product = {
  id: string;
  name: string;
  description: string | null;
  price: number;
  currency: string;
  active: boolean;
  truehostPackage: string | null;
};

type CatalogueResponse = { packages?: string[]; products?: Product[]; error?: string };

export function TruehostHostingSettings() {
  const [packages, setPackages] = useState<string[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState<string | null>(null);

  async function load() {
    setLoading(true);
    try {
      const response = await fetch('/api/admin/providers/truehost/catalog', { cache: 'no-store' });
      const result = await response.json() as CatalogueResponse;
      if (!response.ok) throw new Error(result.error ?? 'Unable to load the Truehost catalogue.');
      const nextProducts = result.products ?? [];
      setPackages(result.packages ?? []);
      setProducts(nextProducts);
      setDrafts(Object.fromEntries(nextProducts.map((product) => [product.id, product.truehostPackage ?? ''])));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Unable to load the Truehost catalogue.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { void load(); }, []);

  async function save(productId: string) {
    const packageName = drafts[productId]?.trim();
    if (!packageName) { toast.error('Choose a WHM package first.'); return; }
    setSaving(productId);
    try {
      const response = await fetch('/api/admin/providers/truehost/catalog', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ productId, packageName }),
      });
      const result = await response.json() as { error?: string };
      if (!response.ok) throw new Error(result.error ?? 'Unable to save this package mapping.');
      setProducts((current) => current.map((product) => product.id === productId ? { ...product, truehostPackage: packageName } : product));
      toast.success('Hosting package mapping saved.');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Unable to save this package mapping.');
    } finally {
      setSaving(null);
    }
  }

  return (
    <div className="mt-6 space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-sm font-medium text-primary">Truehost WHM integration</p>
          <h3 className="mt-1 font-display text-2xl font-bold">Hosting package setup</h3>
          <p className="mt-2 max-w-3xl text-sm text-muted-foreground">Map each customer-facing HostSuite hosting product to the exact package already created in your reseller WHM account. Only verified package names can be saved.</p>
        </div>
        <Button variant="outline" size="sm" onClick={() => void load()} disabled={loading}><RefreshCw className={loading ? 'mr-2 h-4 w-4 animate-spin' : 'mr-2 h-4 w-4'} />Refresh</Button>
      </div>

      {loading ? (
        <div className="flex items-center gap-3 rounded-xl border bg-card p-6 text-sm text-muted-foreground"><Loader2 className="h-5 w-5 animate-spin" />Reading packages from WHM…</div>
      ) : (
        <>
          <Card>
            <CardHeader><CardTitle className="flex items-center gap-2"><Server className="h-5 w-5 text-primary" />Packages detected in WHM</CardTitle></CardHeader>
            <CardContent>
              {packages.length ? <div className="flex flex-wrap gap-2">{packages.map((name) => <Badge key={name} variant="outline" className="font-mono text-xs">{name}</Badge>)}</div> : <p className="text-sm text-muted-foreground">WHM returned no packages. Check the reseller package setup and API permissions.</p>}
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle>HostSuite hosting products</CardTitle></CardHeader>
            <CardContent className="space-y-4">
              {products.length ? products.map((product) => (
                <div key={product.id} className="grid gap-3 rounded-xl border p-4 md:grid-cols-[minmax(0,1fr)_minmax(240px,0.9fr)_auto] md:items-center">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2"><p className="font-semibold">{product.name}</p><Badge variant="outline">{product.active ? 'Active' : 'Inactive'}</Badge></div>
                    <p className="mt-1 text-sm text-muted-foreground">{product.description || 'Hosting product'} · {product.currency} {Number(product.price).toLocaleString()}</p>
                    <p className="mt-1 break-all text-xs text-muted-foreground">Current mapping: {product.truehostPackage || 'Not mapped'}</p>
                  </div>
                  <label className="block">
                    <span className="mb-1 block text-xs font-medium text-muted-foreground">WHM package</span>
                    <select value={drafts[product.id] ?? ''} onChange={(event) => setDrafts((current) => ({ ...current, [product.id]: event.target.value }))} className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm">
                      <option value="">Select a package</option>
                      {packages.map((name) => <option key={name} value={name}>{name}</option>)}
                    </select>
                  </label>
                  <Button onClick={() => void save(product.id)} disabled={saving !== null || !packages.length || !drafts[product.id] || drafts[product.id] === product.truehostPackage} className="w-full md:w-auto">
                    {saving === product.id ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}Save mapping
                  </Button>
                </div>
              )) : <p className="text-sm text-muted-foreground">No hosting products exist in the billing catalogue yet. Create the customer-facing products first, then return here to map them.</p>}
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}

'use client';

import { useCallback, useEffect, useState } from 'react';
import { Loader2, RefreshCw, Save, Server } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { toast } from 'sonner';

type HostingOrder = {
  id: string; userId: string; orderId: string; name: string;
  status: string; domain: string; createdAt: string; paidAt: string | null;
};
type Draft = { supplier: string; accountReference: string; username: string; controlPanelUrl: string; renewalDueAt: string };

export function ManualHostingFulfilmentPanel() {
  const [orders, setOrders] = useState<HostingOrder[]>([]);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const response = await fetch('/api/admin/hosting/manual-fulfilment', { cache: 'no-store' });
      const result = await response.json() as { services?: HostingOrder[]; error?: string };
      if (!response.ok) throw new Error(result.error ?? 'Unable to load hosting orders.');
      const rows = result.services ?? [];
      setOrders(rows);
      setDrafts((current) => Object.fromEntries(rows.map((row) => [row.id, current[row.id] ?? {
        supplier: '', accountReference: '', username: '', controlPanelUrl: '', renewalDueAt: '',
      }])));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Unable to load hosting orders.');
    } finally { setLoading(false); }
  }, []);

  useEffect(() => { void load(); }, [load]);

  function change(id: string, key: keyof Draft, value: string) {
    setDrafts((current) => ({ ...current, [id]: { ...current[id], [key]: value } }));
  }

  async function fulfil(id: string) {
    const draft = drafts[id];
    if (!draft) return;
    setSaving(id);
    try {
      const response = await fetch('/api/admin/hosting/manual-fulfilment', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          serviceId: id, supplier: draft.supplier, accountReference: draft.accountReference || undefined,
          username: draft.username, controlPanelUrl: draft.controlPanelUrl,
          renewalDueAt: draft.renewalDueAt ? new Date(draft.renewalDueAt).toISOString() : undefined,
        }),
      });
      const result = await response.json() as { error?: string };
      if (!response.ok) throw new Error(result.error ?? 'Unable to save the hosting account.');
      toast.success('Hosting account linked to the customer portal.');
      await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Unable to save the hosting account.');
    } finally { setSaving(null); }
  }

  return <Card className="mt-6">
    <CardHeader className="flex flex-row items-center justify-between gap-3">
      <div><CardTitle className="flex items-center gap-2"><Server className="h-5 w-5 text-primary"/>Manual hosting fulfilment</CardTitle>
        <p className="mt-1 text-sm text-muted-foreground">For paid self-service orders when automatic reseller provisioning is unavailable. Buy and set up hosting privately, then link the customer's cPanel.</p></div>
      <Button size="sm" variant="outline" onClick={() => void load()} disabled={loading}><RefreshCw className="mr-2 h-4 w-4"/>Refresh</Button>
    </CardHeader>
    <CardContent className="space-y-4">
      {loading ? <div className="flex items-center gap-2 py-6 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin"/>Loading paid orders…</div>
      : orders.length === 0 ? <p className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">No paid hosting orders are waiting for manual fulfilment.</p>
      : orders.map((order) => {
        const draft = drafts[order.id] ?? { supplier: '', accountReference: '', username: '', controlPanelUrl: '', renewalDueAt: '' };
        return <div key={order.id} className="space-y-4 rounded-xl border p-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div><p className="font-semibold">{order.name}</p><p className="text-sm text-muted-foreground">{order.domain || 'Domain not recorded'} · Customer {order.userId.slice(0, 8)}</p><p className="text-xs text-muted-foreground">Order {order.orderId.slice(0, 8)} · {order.status.replaceAll('_', ' ')}</p></div>
            <span className="rounded-full border px-2.5 py-1 text-xs">{order.status === 'paid' ? 'Awaiting setup' : 'Provisioning failed'}</span>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div><Label>Hosting supplier (internal)</Label><Input value={draft.supplier} onChange={(e) => change(order.id, 'supplier', e.target.value)} placeholder="Supplier name"/></div>
            <div><Label>Supplier account reference (optional)</Label><Input value={draft.accountReference} onChange={(e) => change(order.id, 'accountReference', e.target.value)} placeholder="Internal reference"/></div>
            <div><Label>cPanel username</Label><Input value={draft.username} onChange={(e) => change(order.id, 'username', e.target.value)} placeholder="Account username"/></div>
            <div><Label>Secure cPanel URL</Label><Input value={draft.controlPanelUrl} onChange={(e) => change(order.id, 'controlPanelUrl', e.target.value)} placeholder="https://server.example.com:2083"/></div>
            <div><Label>Renewal date (optional)</Label><Input type="date" value={draft.renewalDueAt} onChange={(e) => change(order.id, 'renewalDueAt', e.target.value)}/></div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-3"><p className="max-w-xl text-xs text-muted-foreground">Do not enter passwords here. The customer will open the cPanel login page from HostSuite using the access method provided by the hosting supplier.</p><Button onClick={() => void fulfil(order.id)} disabled={saving !== null || !draft.supplier.trim() || !draft.username.trim() || !draft.controlPanelUrl.trim()}>{saving === order.id ? <Loader2 className="mr-2 h-4 w-4 animate-spin"/> : <Save className="mr-2 h-4 w-4"/>}Save and activate</Button></div>
        </div>;
      })}
    </CardContent>
  </Card>;
}

'use client';

import { useCallback, useEffect, useState } from 'react';
import { Loader2, RefreshCw, Save, Server } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { toast } from 'sonner';

type Stage = 'awaiting_purchase' | 'purchased' | 'configuring' | 'connected' | 'completed' | 'failed';
type HostingOrder = {
  id: string; userId: string; orderId: string; name: string; status: string;
  domain: string; managementMode: string; createdAt: string; paidAt: string | null;
  stage: Stage; supplierName: string; supplierAccountReference: string;
  purchaseCost: string; purchaseCurrency: string; renewalCost: string;
  renewalCurrency: string; purchasedAt: string; internalNotes: string; internalFailureReason: string;
  username: string; controlPanelUrl: string; renewalDueAt: string;
};
type Draft = {
  stage: Stage; supplierName: string; supplierAccountReference: string;
  purchaseCost: string; purchaseCurrency: string; renewalCost: string;
  renewalCurrency: string; purchasedAt: string; internalNotes: string; internalFailureReason: string;
  username: string; controlPanelUrl: string; renewalDueAt: string;
};
const stages: { value: Stage; label: string }[] = [
  { value: 'awaiting_purchase', label: 'Awaiting purchase' },
  { value: 'purchased', label: 'Hosting purchased' },
  { value: 'configuring', label: 'Configuring account' },
  { value: 'connected', label: 'Connected to HostSuite' },
  { value: 'completed', label: 'Completed' },
  { value: 'failed', label: 'Failed' },
];
const blankDraft = (): Draft => ({
  stage: 'awaiting_purchase', supplierName: '', supplierAccountReference: '',
  purchaseCost: '', purchaseCurrency: 'NGN', renewalCost: '', renewalCurrency: 'NGN',
  purchasedAt: '', internalNotes: '', internalFailureReason: '', username: '', controlPanelUrl: '', renewalDueAt: '',
});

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
        ...blankDraft(),
        stage: row.stage ?? 'awaiting_purchase',
        supplierName: row.supplierName ?? '',
        supplierAccountReference: row.supplierAccountReference ?? '',
        purchaseCost: row.purchaseCost ?? '',
        purchaseCurrency: row.purchaseCurrency ?? 'NGN',
        renewalCost: row.renewalCost ?? '',
        renewalCurrency: row.renewalCurrency ?? 'NGN',
        purchasedAt: row.purchasedAt ?? '',
        internalNotes: row.internalNotes ?? '',
        internalFailureReason: row.internalFailureReason ?? '',
        username: row.username ?? '',
        controlPanelUrl: row.controlPanelUrl ?? '',
        renewalDueAt: row.renewalDueAt ? row.renewalDueAt.slice(0, 10) : '',
      }])));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Unable to load hosting orders.');
    } finally { setLoading(false); }
  }, []);

  useEffect(() => { void load(); }, [load]);

  function change(id: string, key: keyof Draft, value: string) {
    setDrafts((current) => ({ ...current, [id]: { ...(current[id] ?? blankDraft()), [key]: value } }));
  }

  async function save(id: string) {
    const draft = drafts[id];
    if (!draft || (draft.stage !== 'failed' && !draft.supplierName.trim()) || (draft.stage === 'failed' && !draft.internalFailureReason.trim())) {
      toast.error(draft?.stage === 'failed' ? 'Enter the internal failure reason before saving.' : 'Enter the hosting supplier before saving.');
      return;
    }
    setSaving(id);
    try {
      const response = await fetch('/api/admin/hosting/manual-fulfilment', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          serviceId: id,
          stage: draft.stage,
          supplierName: draft.supplierName,
          supplierAccountReference: draft.supplierAccountReference || undefined,
          purchaseCost: draft.purchaseCost.trim() ? Number(draft.purchaseCost) : undefined,
          purchaseCurrency: draft.purchaseCurrency.toUpperCase(),
          renewalCost: draft.renewalCost.trim() ? Number(draft.renewalCost) : undefined,
          renewalCurrency: draft.renewalCurrency.toUpperCase(),
          purchasedAt: draft.purchasedAt ? new Date(draft.purchasedAt).toISOString() : undefined,
          internalNotes: draft.internalNotes || undefined,
          internalFailureReason: draft.internalFailureReason || undefined,
          username: draft.username || undefined,
          controlPanelUrl: draft.controlPanelUrl || undefined,
          renewalDueAt: draft.renewalDueAt ? new Date(draft.renewalDueAt).toISOString() : undefined,
        }),
      });
      const result = await response.json() as { error?: string; connected?: boolean; completed?: boolean };
      if (!response.ok) throw new Error(result.error ?? 'Unable to save fulfilment details.');
      toast.success(result.completed ? 'Hosting setup completed and linked to HostSuite.' : result.connected ? 'Hosting account connected to the customer portal.' : 'Fulfilment progress saved.');
      await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Unable to save fulfilment details.');
    } finally { setSaving(null); }
  }

  return <Card className="mt-6">
    <CardHeader className="flex flex-row items-center justify-between gap-3">
      <div><CardTitle className="flex items-center gap-2"><Server className="h-5 w-5 text-primary"/>Hosting fulfilment</CardTitle>
        <p className="mt-1 text-sm text-muted-foreground">Choose the supplier, record private purchasing details and update the customer's setup progress. Supplier records stay in the admin backend.</p></div>
      <Button size="sm" variant="outline" onClick={() => void load()} disabled={loading}><RefreshCw className="mr-2 h-4 w-4"/>Refresh</Button>
    </CardHeader>
    <CardContent className="space-y-4">
      <datalist id="hosting-suppliers"><option value="Truehost"/><option value="WhoGoHost"/><option value="SmartWeb"/><option value="Other"/></datalist>
      {loading ? <div className="flex items-center gap-2 py-6 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin"/>Loading hosting orders…</div>
      : orders.length === 0 ? <p className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">No hosting orders are waiting for fulfilment.</p>
      : orders.map((order) => {
        const draft = drafts[order.id] ?? blankDraft();
        return <div key={order.id} className="space-y-4 rounded-xl border p-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div><p className="font-semibold">{order.name}</p><p className="text-sm text-muted-foreground">{order.domain || 'Domain not recorded'} · Customer {order.userId.slice(0, 8)}</p><p className="text-xs text-muted-foreground">Order {order.orderId.slice(0, 8)} · {order.managementMode === 'hostsuite' ? 'Managed Hosting by Vobels' : 'Self-service fulfilment'}</p></div>
            <span className="rounded-full border px-2.5 py-1 text-xs">{stages.find((item) => item.value === order.stage)?.label ?? order.status}</span>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div><Label>Hosting supplier (internal)</Label><Input list="hosting-suppliers" value={draft.supplierName} onChange={(e) => change(order.id, 'supplierName', e.target.value)} placeholder="Choose or enter supplier"/></div>
            <div><Label>Supplier account / purchase reference</Label><Input value={draft.supplierAccountReference} onChange={(e) => change(order.id, 'supplierAccountReference', e.target.value)} placeholder="Internal reference (optional)"/></div>
            <div><Label>Purchase cost</Label><Input type="number" min="0" value={draft.purchaseCost} onChange={(e) => change(order.id, 'purchaseCost', e.target.value)} placeholder="0.00"/></div>
            <div><Label>Purchase currency</Label><Input value={draft.purchaseCurrency} maxLength={3} onChange={(e) => change(order.id, 'purchaseCurrency', e.target.value)} placeholder="NGN"/></div>
            <div><Label>Supplier renewal cost</Label><Input type="number" min="0" value={draft.renewalCost} onChange={(e) => change(order.id, 'renewalCost', e.target.value)} placeholder="Optional"/></div>
            <div><Label>Renewal currency</Label><Input value={draft.renewalCurrency} maxLength={3} onChange={(e) => change(order.id, 'renewalCurrency', e.target.value)} placeholder="NGN"/></div>
            <div><Label>Purchase date</Label><Input type="date" value={draft.purchasedAt} onChange={(e) => change(order.id, 'purchasedAt', e.target.value)}/></div>
            <div><Label>Customer setup progress</Label><select className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm" value={draft.stage} onChange={(e) => change(order.id, 'stage', e.target.value)}>{stages.map((stage) => <option key={stage.value} value={stage.value}>{stage.label}</option>)}</select></div>
            <div><Label>cPanel username (required to connect)</Label><Input value={draft.username} onChange={(e) => change(order.id, 'username', e.target.value)} placeholder="Account username"/></div>
            <div><Label>Secure cPanel URL (required to connect)</Label><Input value={draft.controlPanelUrl} onChange={(e) => change(order.id, 'controlPanelUrl', e.target.value)} placeholder="https://server.example.com:2083"/></div>
            <div><Label>Customer renewal date</Label><Input type="date" value={draft.renewalDueAt} onChange={(e) => change(order.id, 'renewalDueAt', e.target.value)}/></div>
            {draft.stage === 'failed' && <div className="sm:col-span-2"><Label>Failure reason (admin only, required)</Label><Input value={draft.internalFailureReason} onChange={(e) => change(order.id, 'internalFailureReason', e.target.value)} placeholder="Record what went wrong for the internal team"/></div>}
            <div className="sm:col-span-2"><Label>Internal fulfilment notes (admin only)</Label><Input value={draft.internalNotes} onChange={(e) => change(order.id, 'internalNotes', e.target.value)} placeholder="Purchase details, setup notes, supplier contact reference…"/></div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-3"><p className="max-w-xl text-xs text-muted-foreground">Never enter passwords here. Supplier name, purchase costs, references and internal notes are not shown to customers.</p><Button onClick={() => void save(order.id)} disabled={saving !== null || (draft.stage !== 'failed' && !draft.supplierName.trim()) || (draft.stage === 'failed' && !draft.internalFailureReason.trim())}>{saving === order.id ? <Loader2 className="mr-2 h-4 w-4 animate-spin"/> : <Save className="mr-2 h-4 w-4"/>}Save progress</Button></div>
        </div>;
      })}
    </CardContent>
  </Card>;
}

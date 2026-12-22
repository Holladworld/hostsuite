'use client';

import { useCallback, useEffect, useState } from 'react';
import { Loader2, RefreshCw, Save } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { toast } from 'sonner';

type Plan = {
  planKey: 'starter_ops' | 'managed_growth';
  name: string;
  tagline: string;
  features: string[];
  includedServiceKinds: string[];
  launchAnnual: number | null;
  standard: { monthly: number | null; quarterly: number | null; yearly: number | null };
  pricingStage: 'launch' | 'standard' | 'mixed';
};
type Draft = Omit<Plan, 'launchAnnual' | 'standard' | 'pricingStage'> & {
  launchAnnual: string;
  standard: { monthly: string; quarterly: string; yearly: string };
};

export function ManagedPlanCataloguePanel() {
  const [plans, setPlans] = useState<Plan[]>([]);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState<string | null>(null);
  const [pricingStage, setPricingStage] = useState<'launch' | 'standard' | 'mixed'>('mixed');
  const [savingStage, setSavingStage] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const response = await fetch('/api/admin/billing/managed-catalogue', { cache: 'no-store' });
      const result = await response.json() as { plans?: Plan[]; error?: string };
      if (!response.ok) throw new Error(result.error || 'Unable to load managed plans.');
      const items = result.plans ?? [];
      setPlans(items);
      const stages = new Set(items.map((item) => item.pricingStage));
      setPricingStage(stages.size === 1 ? items[0]?.pricingStage ?? 'mixed' : 'mixed');
      setDrafts(Object.fromEntries(items.map((plan) => [plan.planKey, {
        planKey: plan.planKey,
        name: plan.name,
        tagline: plan.tagline,
        features: plan.features,
        includedServiceKinds: plan.includedServiceKinds,
        launchAnnual: String(plan.launchAnnual ?? ''),
        standard: {
          monthly: String(plan.standard.monthly ?? ''),
          quarterly: String(plan.standard.quarterly ?? ''),
          yearly: String(plan.standard.yearly ?? ''),
        },
      }])));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Unable to load managed plans.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  async function changePricingStage(nextStage: 'launch' | 'standard') {
    setSavingStage(true);
    try {
      const response = await fetch('/api/admin/billing/managed-catalogue', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pricingStage: nextStage }),
      });
      const result = await response.json() as { success?: boolean; error?: string };
      if (!response.ok || !result.success) throw new Error(result.error || 'Unable to change public pricing stage.');
      toast.success(nextStage === 'launch' ? 'Launch offer is now public.' : 'Standard subscription pricing is now public.');
      await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Unable to change public pricing stage.');
    } finally {
      setSavingStage(false);
    }
  }

  async function save(planKey: string) {
    const draft = drafts[planKey];
    if (!draft) return;
    const amount = (value: string) => Number(value);
    const payload = {
      planKey: draft.planKey,
      name: draft.name.trim(),
      tagline: draft.tagline.trim(),
      features: draft.features.map((item) => item.trim()).filter(Boolean),
      includedServiceKinds: draft.includedServiceKinds,
      launchAnnual: amount(draft.launchAnnual),
      standard: {
        monthly: amount(draft.standard.monthly),
        quarterly: amount(draft.standard.quarterly),
        yearly: amount(draft.standard.yearly),
      },
    };
    setSaving(planKey);
    try {
      const response = await fetch('/api/admin/billing/managed-catalogue', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const result = await response.json() as { success?: boolean; error?: string };
      if (!response.ok || !result.success) throw new Error(result.error || 'Unable to save managed plan.');
      toast.success('Managed plan definition and pricing saved.');
      await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Unable to save managed plan.');
    } finally {
      setSaving(null);
    }
  }

  if (loading) return <div className="flex justify-center py-10"><Loader2 className="h-6 w-6 animate-spin" /></div>;

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="font-display text-lg font-semibold">Managed plan catalogue</h3>
          <p className="mt-1 text-sm text-muted-foreground">Edit public plan names, descriptions, included features and the complete price schedule. Use the public pricing stage control above to choose which schedule customers can purchase.</p>
        </div>
        <Button type="button" variant="outline" size="sm" onClick={() => void load()} disabled={saving !== null}>
          <RefreshCw className="mr-2 h-4 w-4" />Refresh
        </Button>
      </div>
      <div className="rounded-xl border bg-card p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h4 className="font-semibold">Public pricing stage</h4>
            <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
              Choose which price schedule customers can purchase. This switches both managed plans together; it does not change their prices.
            </p>
            <p className="mt-2 text-xs font-medium">
              Current: {pricingStage === 'launch' ? 'Launch offer' : pricingStage === 'standard' ? 'Standard pricing' : 'Mixed or unavailable configuration'}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" variant={pricingStage === 'launch' ? 'default' : 'outline'} disabled={savingStage || pricingStage === 'launch'} onClick={() => void changePricingStage('launch')}>
              {savingStage ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}Make launch offer public
            </Button>
            <Button type="button" size="sm" variant={pricingStage === 'standard' ? 'default' : 'outline'} disabled={savingStage || pricingStage === 'standard'} onClick={() => void changePricingStage('standard')}>
              {savingStage ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}Switch to standard pricing
            </Button>
          </div>
        </div>
      </div>
      {plans.map((plan) => {
        const draft = drafts[plan.planKey];
        if (!draft) return null;
        return (
          <div key={plan.planKey} className="space-y-4 rounded-xl border bg-card p-4 sm:p-5">
            <h4 className="font-semibold">{plan.name}</h4>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="space-y-1.5 text-xs font-medium text-muted-foreground">Public plan name
                <Input value={draft.name} maxLength={100} onChange={(event) => setDrafts((current) => ({ ...current, [plan.planKey]: { ...draft, name: event.target.value } }))} />
              </label>
              <label className="space-y-1.5 text-xs font-medium text-muted-foreground">Short description
                <Input value={draft.tagline} maxLength={300} onChange={(event) => setDrafts((current) => ({ ...current, [plan.planKey]: { ...draft, tagline: event.target.value } }))} />
              </label>
            </div>
            <label className="block space-y-1.5 text-xs font-medium text-muted-foreground">Included features — one per line
              <Textarea rows={7} value={draft.features.join('\n')} onChange={(event) => setDrafts((current) => ({ ...current, [plan.planKey]: { ...draft, features: event.target.value.split('\n') } }))} />
            </label>
            <fieldset className="space-y-2">
              <legend className="text-xs font-medium text-muted-foreground">Services included in this plan</legend>
              <div className="grid gap-2 sm:grid-cols-2">
                {[
                  ['email_setup', 'Corporate email setup'],
                  ['website_business_audit', 'Website & Business Audit'],
                  ['ga4_setup', 'Google Analytics 4 setup'],
                  ['search_console_setup', 'Google Search Console setup'],
                  ['backup_weekly', 'Weekly website backups'],
                  ['backup_daily', 'Daily website backups'],
                  ['availability_monitoring', 'Website availability monitoring'],
                ].map(([value, label]) => (
                  <label key={value} className="flex items-center gap-2 text-sm">
                    <input type="checkbox" checked={draft.includedServiceKinds.includes(value)} onChange={(event) => setDrafts((current) => ({
                      ...current,
                      [plan.planKey]: {
                        ...draft,
                        includedServiceKinds: event.target.checked
                          ? [...draft.includedServiceKinds, value]
                          : draft.includedServiceKinds.filter((item) => item !== value),
                      },
                    }))} className="h-4 w-4 accent-primary" />
                    {label}
                  </label>
                ))}
              </div>
            </fieldset>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <label className="space-y-1.5 text-xs font-medium text-muted-foreground">Launch annual price (₦)
                <Input inputMode="numeric" value={draft.launchAnnual} onChange={(event) => setDrafts((current) => ({ ...current, [plan.planKey]: { ...draft, launchAnnual: event.target.value } }))} />
              </label>
              <label className="space-y-1.5 text-xs font-medium text-muted-foreground">Standard monthly (₦)
                <Input inputMode="numeric" value={draft.standard.monthly} onChange={(event) => setDrafts((current) => ({ ...current, [plan.planKey]: { ...draft, standard: { ...draft.standard, monthly: event.target.value } } }))} />
              </label>
              <label className="space-y-1.5 text-xs font-medium text-muted-foreground">Standard quarterly (₦)
                <Input inputMode="numeric" value={draft.standard.quarterly} onChange={(event) => setDrafts((current) => ({ ...current, [plan.planKey]: { ...draft, standard: { ...draft.standard, quarterly: event.target.value } } }))} />
              </label>
              <label className="space-y-1.5 text-xs font-medium text-muted-foreground">Standard annual (₦)
                <Input inputMode="numeric" value={draft.standard.yearly} onChange={(event) => setDrafts((current) => ({ ...current, [plan.planKey]: { ...draft, standard: { ...draft.standard, yearly: event.target.value } } }))} />
              </label>
            </div>
            <div className="flex justify-end">
              <Button type="button" onClick={() => void save(plan.planKey)} disabled={saving !== null}>
                {saving === plan.planKey ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
                Save {plan.name}
              </Button>
            </div>
          </div>
        );
      })}
    </section>
  );
}

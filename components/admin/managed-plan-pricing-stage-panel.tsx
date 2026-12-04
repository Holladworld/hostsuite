'use client';

import { useCallback, useEffect, useState } from 'react';
import { Loader2, RefreshCw, ToggleLeft } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { toast } from 'sonner';

type Stage = 'launch' | 'standard' | 'unconfigured';

export function ManagedPlanPricingStagePanel() {
  const [stage, setStage] = useState<Stage>('unconfigured');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const response = await fetch('/api/admin/billing/pricing-stage', { cache: 'no-store' });
      const result = await response.json() as { stage?: Stage; error?: string };
      if (!response.ok) throw new Error(result.error || 'Unable to load pricing stage.');
      setStage(result.stage ?? 'unconfigured');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Unable to load pricing stage.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  async function switchStage(nextStage: Exclude<Stage, 'unconfigured'>) {
    if (nextStage === stage || saving) return;
    setSaving(true);
    try {
      const response = await fetch('/api/admin/billing/pricing-stage', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ stage: nextStage }),
      });
      const result = await response.json() as { success?: boolean; error?: string };
      if (!response.ok || !result.success) throw new Error(result.error || 'Unable to switch pricing stage.');
      setStage(nextStage);
      toast.success(nextStage === 'launch' ? 'Launch pricing is now active.' : 'Standard pricing is now active.');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Unable to switch pricing stage.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="mt-6 rounded-2xl border border-border bg-card p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <ToggleLeft className="h-5 w-5 text-primary" />
            <h3 className="font-display text-lg font-semibold text-foreground">Managed-care pricing stage</h3>
          </div>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
            Only one stage is published at a time. Launch plans are annual one-time payments; standard plans offer monthly, quarterly or annual terms.
          </p>
        </div>
        <Badge variant={stage === 'standard' ? 'default' : 'secondary'}>
          {loading ? 'Checking…' : stage === 'unconfigured' ? 'Not configured' : stage === 'launch' ? 'Launch active' : 'Standard active'}
        </Badge>
      </div>
      <div className="mt-5 flex flex-wrap gap-3">
        <Button type="button" variant={stage === 'launch' ? 'default' : 'outline'} onClick={() => void switchStage('launch')} disabled={loading || saving || stage === 'launch'}>
          {saving && stage !== 'launch' ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
          Activate launch pricing
        </Button>
        <Button type="button" variant={stage === 'standard' ? 'default' : 'outline'} onClick={() => void switchStage('standard')} disabled={loading || saving || stage === 'standard'}>
          {saving && stage !== 'standard' ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
          Activate standard pricing
        </Button>
        <Button type="button" variant="ghost" onClick={() => void load()} disabled={loading || saving}>
          <RefreshCw className="mr-2 h-4 w-4" /> Refresh
        </Button>
      </div>
    </section>
  );
}

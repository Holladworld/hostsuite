'use client';

import { useState, useEffect } from 'react';
import {
  Settings2,
  Save,
  Loader2,
  Type,
} from 'lucide-react';
import { useAdminSettings } from '@/hooks/use-admin';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { Button } from '@/components/ui/button';
import { toast } from 'sonner';
import { ManagedPlanPricingStagePanel } from '@/components/admin/managed-plan-pricing-stage-panel';
import { DomainPricingPanel } from '@/components/admin/domain-pricing-panel';
import { HostingPricingPanel } from '@/components/admin/hosting-pricing-panel';
import { TruehostHostingSettings } from '@/components/admin/truehost-hosting-settings';

export function AdminContentPanel() {
  const { settings, loading, saveSetting } = useAdminSettings();

  const [hero, setHero] = useState({
    headline: '',
    subheadline: '',
    hotlineText: '',
    whatsappDisplay: '',
  });
  const [saving, setSaving] = useState<string | null>(null);

  useEffect(() => {
    if (settings.hero) {
      setHero((prev) => ({
        ...prev,
        headline: settings.hero?.headline ?? prev.headline,
        subheadline: settings.hero?.subheadline ?? prev.subheadline,
        hotlineText: settings.hero?.hotlineText ?? prev.hotlineText,
        whatsappDisplay: settings.hero?.whatsappDisplay ?? prev.whatsappDisplay,
      }));
    }
  }, [settings]);

  async function handleSaveHero() {
    setSaving('hero');
    const ok = await saveSetting('hero', hero);
    if (ok) toast.success('Homepage hero content saved.');
    else toast.error('Failed to save hero content.');
    setSaving(null);
  }

  if (loading) {
    return (
      <div className="flex justify-center py-20">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
      </div>
    );
  }

  return (
    <div>
      <h2 className="flex items-center gap-2 font-display text-xl font-bold text-foreground">
        <Settings2 className="h-5 w-5 text-primary" /> Services, Pricing &amp; Website Content
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">
        One workspace for domain registration pricing, hosting packages, managed-care pricing and public website content. All service settings are displayed below without nested menus or accordions.
      </p>

      {/* Hero Section */}
      <div className="mt-8 rounded-2xl border border-border bg-card p-6">
        <div className="flex items-center gap-2">
          <Type className="h-5 w-5 text-primary" />
          <h3 className="font-display text-lg font-semibold text-foreground">Hero Section</h3>
        </div>

        <div className="mt-4 space-y-4">
          <div>
            <Label htmlFor="hero-headline">Hero Headline</Label>
            <Input
              id="hero-headline"
              value={hero.headline}
              onChange={(e) => setHero({ ...hero, headline: e.target.value })}
              placeholder="Your Developer Disappeared. Your Server Is Down. We Fix Both."
              className="mt-1.5"
            />
          </div>
          <div>
            <Label htmlFor="hero-subheadline">Hero Subheadline</Label>
            <Textarea
              id="hero-subheadline"
              value={hero.subheadline}
              onChange={(e) => setHero({ ...hero, subheadline: e.target.value })}
              placeholder="HostSuite is your fractional CTO and web operations team…"
              className="mt-1.5 min-h-[80px]"
            />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <Label htmlFor="hotline-text">Emergency Hotline Text</Label>
              <Input
                id="hotline-text"
                value={hero.hotlineText}
                onChange={(e) => setHero({ ...hero, hotlineText: e.target.value })}
                placeholder="Emergency Infrastructure Hotline"
                className="mt-1.5"
              />
            </div>
            <div>
              <Label htmlFor="whatsapp-display">WhatsApp Display Number</Label>
              <Input
                id="whatsapp-display"
                value={hero.whatsappDisplay}
                onChange={(e) => setHero({ ...hero, whatsappDisplay: e.target.value })}
                placeholder="+234 814 224 3764"
                className="mt-1.5"
              />
            </div>
          </div>
          <Button onClick={handleSaveHero} disabled={saving === 'hero'} className="gap-2">
            {saving === 'hero' ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Save className="h-4 w-4" />
            )}
            Save Hero Content
          </Button>
        </div>
      </div>

      <section className="mt-8 space-y-3">
        <div className="border-b pb-3"><p className="text-xs font-semibold uppercase tracking-wider text-primary">01 · Domains</p><h3 className="mt-1 font-display text-lg font-semibold">Domain registration &amp; pricing</h3><p className="mt-1 text-sm text-muted-foreground">Supplier TLD coverage, registration, renewal, transfer, markups and recent price history.</p></div>
        <DomainPricingPanel />
      </section>

      <section className="mt-10 space-y-3">
        <div className="border-b pb-3"><p className="text-xs font-semibold uppercase tracking-wider text-primary">02 · Hosting</p><h3 className="mt-1 font-display text-lg font-semibold">Hosting provider &amp; plans</h3><p className="mt-1 text-sm text-muted-foreground">Truehost connection, WHM packages, package verification, hosting resources and customer prices.</p></div>
        <TruehostHostingSettings />
        <HostingPricingPanel />
      </section>

      <section className="mt-10 space-y-3">
        <div className="border-b pb-3"><p className="text-xs font-semibold uppercase tracking-wider text-primary">03 · Managed care</p><h3 className="mt-1 font-display text-lg font-semibold">Managed-care pricing</h3><p className="mt-1 text-sm text-muted-foreground">Control which managed-care pricing stage is currently published.</p></div>
        <ManagedPlanPricingStagePanel />
      </section>

    </div>
  );
}

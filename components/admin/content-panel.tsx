'use client';

import { useState, useEffect } from 'react';
import {
  Settings2, Save, Loader2, Type, Globe2, Server, Wrench,
} from 'lucide-react';
import { useAdminSettings } from '@/hooks/use-admin';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { Button } from '@/components/ui/button';
import { toast } from 'sonner';
import { ManagedPlanPricingStagePanel } from '@/components/admin/managed-plan-pricing-stage-panel';
import { ManagedPlanCataloguePanel } from '@/components/admin/managed-plan-catalogue-panel';
import { DomainPricingPanel } from '@/components/admin/domain-pricing-panel';
import { HostingPricingPanel } from '@/components/admin/hosting-pricing-panel';
import { TruehostHostingSettings } from '@/components/admin/truehost-hosting-settings';

type ContentSection = 'website' | 'domains' | 'hosting' | 'managed-care';

const sections: { id: ContentSection; label: string; description: string; icon: typeof Type }[] = [
  { id: 'website', label: 'Website Content', description: 'Homepage text and public-facing content settings.', icon: Type },
  { id: 'domains', label: 'Domains', description: 'Supplier coverage, registration, renewal, transfer and domain pricing.', icon: Globe2 },
  { id: 'hosting', label: 'Hosting', description: 'Truehost connection, WHM package mapping, resources and hosting prices.', icon: Server },
  { id: 'managed-care', label: 'Managed Care', description: 'Published managed-care pricing stage and plan settings.', icon: Wrench },
];

export function AdminContentPanel() {
  const { settings, loading, saveSetting } = useAdminSettings();
  const [activeSection, setActiveSection] = useState<ContentSection>('website');
  const [hero, setHero] = useState({
    headline: '', subheadline: '', hotlineText: '', whatsappDisplay: '',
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
    return <div className="flex justify-center py-20"><Loader2 className="h-8 w-8 animate-spin text-primary" /></div>;
  }

  const currentSection = sections.find((section) => section.id === activeSection)!;

  return (
    <div>
      <h2 className="flex items-center gap-2 font-display text-xl font-bold text-foreground">
        <Settings2 className="h-5 w-5 text-primary" /> Content
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Manage website content and service configuration from dedicated sections within Content.
      </p>

      <div className="mt-6 grid gap-2 sm:grid-cols-2 xl:grid-cols-4" role="navigation" aria-label="Content sections">
        {sections.map((section) => {
          const Icon = section.icon;
          const active = activeSection === section.id;
          return (
            <button
              key={section.id}
              type="button"
              onClick={() => setActiveSection(section.id)}
              aria-current={active ? 'page' : undefined}
              className={`flex items-center gap-3 rounded-xl border p-4 text-left transition-colors ${active ? 'border-primary bg-primary/5 text-foreground' : 'border-border bg-card text-muted-foreground hover:bg-muted/50 hover:text-foreground'}`}
            >
              <Icon className="h-5 w-5 shrink-0 text-primary" />
              <span className="min-w-0">
                <span className="block text-sm font-semibold">{section.label}</span>
                <span className="mt-0.5 block text-xs leading-5 text-muted-foreground">{section.description}</span>
              </span>
            </button>
          );
        })}
      </div>

      <section className="mt-6" aria-labelledby="content-section-title">
        <div className="mb-5 border-b border-border pb-3">
          <h3 id="content-section-title" className="font-display text-lg font-semibold text-foreground">{currentSection.label}</h3>
          <p className="mt-1 text-sm text-muted-foreground">{currentSection.description}</p>
        </div>

        {activeSection === 'website' && (
          <div className="rounded-2xl border border-border bg-card p-6">
            <div className="flex items-center gap-2">
              <Type className="h-5 w-5 text-primary" />
              <h4 className="font-display text-lg font-semibold text-foreground">Hero Section</h4>
            </div>
            <div className="mt-4 space-y-4">
              <div>
                <Label htmlFor="hero-headline">Hero Headline</Label>
                <Input id="hero-headline" value={hero.headline} onChange={(e) => setHero({ ...hero, headline: e.target.value })} placeholder="Your Developer Disappeared. Your Server Is Down. We Fix Both." className="mt-1.5" />
              </div>
              <div>
                <Label htmlFor="hero-subheadline">Hero Subheadline</Label>
                <Textarea id="hero-subheadline" value={hero.subheadline} onChange={(e) => setHero({ ...hero, subheadline: e.target.value })} placeholder="HostSuite is your fractional CTO and web operations team…" className="mt-1.5 min-h-[80px]" />
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <Label htmlFor="hotline-text">Emergency Hotline Text</Label>
                  <Input id="hotline-text" value={hero.hotlineText} onChange={(e) => setHero({ ...hero, hotlineText: e.target.value })} placeholder="Emergency Infrastructure Hotline" className="mt-1.5" />
                </div>
                <div>
                  <Label htmlFor="whatsapp-display">WhatsApp Display Number</Label>
                  <Input id="whatsapp-display" value={hero.whatsappDisplay} onChange={(e) => setHero({ ...hero, whatsappDisplay: e.target.value })} placeholder="+234 814 224 3764" className="mt-1.5" />
                </div>
              </div>
              <Button onClick={handleSaveHero} disabled={saving === 'hero'} className="gap-2">
                {saving === 'hero' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
                Save Hero Content
              </Button>
            </div>
          </div>
        )}

        {activeSection === 'domains' && <DomainPricingPanel />}

        {activeSection === 'hosting' && (
          <div className="space-y-6">
            <TruehostHostingSettings />
            <HostingPricingPanel />
          </div>
        )}

        {activeSection === 'managed-care' && <div className="space-y-6"><ManagedPlanCataloguePanel /><ManagedPlanPricingStagePanel /></div>}
      </section>
    </div>
  );
}

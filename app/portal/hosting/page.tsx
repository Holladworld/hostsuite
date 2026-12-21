'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { AlertTriangle, ArrowRight, CheckCircle2, Loader2, Plus, RefreshCw, Server } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { supabase, useAuth } from '@/lib/supabase-client';

type HostingInstance = { id: string; service_name: string; status: string; configuration: Record<string, unknown> | null; provisioned_at: string | null; renewal_due_at: string | null; auto_renew: boolean; fulfilment_stage: string | null; fulfilment_customer_note: string | null; fulfilment_updated_at: string | null };
type CapabilityResponse = { capabilities?: string[] };
type FulfilmentEvent = { id: string; service_instance_id: string; stage: string; message: string; created_at: string };

function value(input: unknown, fallback = 'Not provided') { return typeof input === 'string' && input.trim() ? input : fallback; }
function customerStatus(status: string, stage: string | null) { if (status === 'provisioning_failed' || status === 'attention_needed' || stage === 'failed') return 'Failed'; if (status === 'active') return stage === 'purchased' || stage === 'configuring' ? 'Processing' : 'Active'; if (stage === 'awaiting_purchase' || status === 'paid' || status === 'pending_setup') return 'Pending'; if (stage === 'purchased' || stage === 'configuring') return 'Processing'; if (stage === 'connected' || stage === 'completed') return 'Active'; return 'Processing'; }
function dateLabel(value: string | null) { return value ? new Date(value).toLocaleDateString('en-NG',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'}) : 'Not scheduled'; }
function fulfilmentLabel(stage: string | null) { return ({ awaiting_purchase: 'Pending', purchased: 'Processing', configuring: 'Processing', connected: 'Active', completed: 'Active', failed: 'Failed' } as Record<string, string>)[stage ?? ''] ?? 'Processing'; }
function statusClass(status: string) {
  if (status === 'Active') return 'border-emerald-500/20 bg-emerald-500/5 text-emerald-700 dark:text-emerald-400';
  if (status === 'Pending') return 'border-amber-500/20 bg-amber-500/5 text-amber-700 dark:text-amber-400';
  if (status === 'Failed') return 'border-destructive/20 bg-destructive/5 text-destructive';
  return 'border-border bg-muted/30 text-muted-foreground';
}

export default function HostingPage() {
  const { user, loading } = useAuth();
  const router = useRouter();
  const [services, setServices] = useState<HostingInstance[]>([]);
  const [eventsByService, setEventsByService] = useState<Record<string, FulfilmentEvent[]>>({});
  const [capabilities, setCapabilities] = useState<string[]>([]);
  const [dataError, setDataError] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [openingServiceId, setOpeningServiceId] = useState<string | null>(null);

  async function openControlPanel(serviceId: string) {
    const popup = window.open('about:blank', '_blank');
    if (!popup) {
      toast.error('Allow pop-ups for HostSuite to open your secure control-panel session.');
      return;
    }
    popup.opener = null;
    setOpeningServiceId(serviceId);
    try {
      const response = await fetch('/api/hosting/control-panel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ serviceId }),
        cache: 'no-store',
      });
      const result = await response.json() as { url?: string; error?: string };
      if (!response.ok || !result.url) throw new Error('We could not open your control panel. Please try again.');
      popup.location.href = result.url;
    } catch (error) {
      console.error('[HostSuite] Control panel session failed:', error);
      popup.close();
      toast.error('We could not open your control panel. Please try again.');
    } finally {
      setOpeningServiceId(null);
    }
  }

  async function load() {
    if (!user) return;
    setRefreshing(true);
    try {
      const [{ data, error }, capabilityResponse] = await Promise.all([
        supabase.from('service_instances').select('id,service_name,status,configuration,provisioned_at,renewal_due_at,auto_renew,fulfilment_stage,fulfilment_customer_note,fulfilment_updated_at').eq('user_id', user.id).eq('service_type', 'hosting').order('created_at', { ascending: false }),
        fetch('/api/provider/capabilities').catch(() => null),
      ]);
      setDataError(Boolean(error));
      if (!error) {
        const rows = (data as HostingInstance[]) ?? [];
        setServices(rows);
        if (rows.length) {
          const { data: eventRows, error: eventError } = await supabase
            .from('hosting_fulfilment_events')
            .select('id,service_instance_id,stage,message,created_at')
            .in('service_instance_id', rows.map((service) => service.id))
            .order('created_at', { ascending: false });
          if (!eventError) {
            const grouped: Record<string, FulfilmentEvent[]> = {};
            for (const event of (eventRows as FulfilmentEvent[]) ?? []) {
              (grouped[event.service_instance_id] ??= []).push(event);
            }
            setEventsByService(grouped);
          } else {
            setEventsByService({});
          }
        } else {
          setEventsByService({});
        }
      }
      if (capabilityResponse?.ok) {
        const result = await capabilityResponse.json() as CapabilityResponse;
        setCapabilities(result.capabilities ?? []);
      } else {
        setCapabilities([]);
      }
    } finally { setRefreshing(false); }
  }

  useEffect(() => {
    if (!loading && !user) router.replace('/portal');
    if (user) void load();
  }, [loading, user, router]);

  const activeCount = useMemo(() => services.filter((service) => service.status === 'active').length, [services]);
  const failedCount = useMemo(() => services.filter((service) => customerStatus(service.status, service.fulfilment_stage) === 'Failed').length, [services]);
  const canOpenControlPanel = capabilities.includes('hosting.controlPanel');

  if (loading || !user) return <div className="flex min-h-screen items-center justify-center"><Loader2 className="h-8 w-8 animate-spin text-primary" /></div>;

  return <main className="min-h-screen bg-background px-4 py-8 sm:px-6 lg:px-8"><div className="mx-auto max-w-6xl">
    <div className="flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between"><div><p className="text-sm font-medium text-primary">Hosting</p><h1 className="mt-1 font-display text-3xl font-bold tracking-tight sm:text-4xl">Your hosting workspace</h1><p className="mt-2 max-w-2xl text-muted-foreground">View and manage the hosting services connected to your HostSuite account.</p></div><div className="flex flex-wrap gap-2"><Button variant="outline" onClick={() => void load()} disabled={refreshing}><RefreshCw className={`mr-2 h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} /> Refresh</Button><Button asChild><Link href="/portal/hosting/get"><Plus className="mr-2 h-4 w-4" /> Get hosting</Link></Button></div></div>

    {dataError && <div className="mt-6 flex gap-3 rounded-2xl border border-amber-500/30 bg-amber-500/5 p-4 text-sm"><AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" /><div><p className="font-semibold">We couldn't load your hosting services.</p><p className="mt-1 text-muted-foreground">Please refresh the page or try again shortly.</p></div></div>}

    {!dataError && <section className="mt-7 grid gap-3 sm:grid-cols-3"><Summary label="Hosting services" value={services.length.toString()} /><Summary label="Active" value={activeCount.toString()} /><Summary label="Failed" value={failedCount.toString()} /></section>}

    {!dataError && services.length === 0 && <Card className="mt-7 border-dashed"><CardHeader><div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-primary/10 text-primary"><Server className="h-6 w-6" /></div><CardTitle className="mt-2">No HostSuite hosting service yet</CardTitle><CardDescription>Buy a hosting plan or tell us about an existing hosting account. We won't show a service here until it is actually connected to your account.</CardDescription></CardHeader><CardContent className="flex flex-wrap gap-3"><Button asChild><Link href="/portal/hosting/get">Choose a hosting plan <ArrowRight className="ml-2 h-4 w-4" /></Link></Button><Button asChild variant="outline"><Link href="/portal/hosting/get">I already have hosting</Link></Button></CardContent></Card>}

    {!dataError && services.length > 0 && <section className="mt-7 space-y-4">{services.map((service) => { const config = service.configuration ?? {}; const domain = value(config.domain); const plan = value(config.planRef ?? config.plan_id); const ready = service.status === 'active'; const displayStatus = customerStatus(service.status, service.fulfilment_stage); return <Card key={service.id} className="overflow-hidden"><CardContent className="p-0"><div className="flex flex-col gap-5 p-5 sm:p-6 lg:flex-row lg:items-center lg:justify-between"><div className="flex min-w-0 gap-4"><div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary"><Server className="h-5 w-5" /></div><div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><h2 className="truncate font-semibold">{service.service_name}</h2><Badge variant="outline" className={`capitalize ${statusClass(displayStatus)}`}>{displayStatus}</Badge></div><div className="mt-2 grid gap-x-6 gap-y-1 text-sm text-muted-foreground sm:grid-cols-2"><span>Domain: <strong className="font-medium text-foreground">{domain}</strong></span><span>Plan: <strong className="font-medium text-foreground">{plan}</strong></span><span>Renewal due: <strong className="font-medium text-foreground">{dateLabel(service.renewal_due_at)}</strong></span><span>Automatic renewal: <strong className="font-medium text-foreground">{service.auto_renew ? 'On' : 'Off'}</strong></span></div>{Boolean(service.fulfilment_customer_note) && ((service.fulfilment_stage && service.fulfilment_stage !== 'completed') || (eventsByService[service.id]?.length ?? 0) > 0) && <div className="mt-3 rounded-xl bg-muted/50 px-3 py-2 text-sm"><p className="font-medium text-foreground">{fulfilmentLabel(service.fulfilment_stage)}</p><p className="mt-1 text-muted-foreground">{service.fulfilment_customer_note || 'Your hosting setup is progressing.'}</p>{(eventsByService[service.id]?.length ?? 0) > 0 && <ol className="mt-3 space-y-2 border-l pl-3">{eventsByService[service.id].map((event) => <li key={event.id} className="text-xs"><p className="font-medium text-foreground">{fulfilmentLabel(event.stage)}</p><p className="text-muted-foreground">{event.message}</p><p className="mt-0.5 text-muted-foreground">{new Date(event.created_at).toLocaleDateString('en-NG',{day:'numeric',month:'short',year:'numeric'})}</p></li>)}</ol>}</div>}</div></div><div className="flex shrink-0 flex-wrap gap-2">{ready && (canOpenControlPanel || Boolean(service.fulfilment_customer_note)) && <Button onClick={() => void openControlPanel(service.id)} disabled={openingServiceId === service.id}>{openingServiceId === service.id ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}Manage Hosting</Button>}<Button asChild variant="outline"><Link href={`/portal/services/${service.id}`}>Manage service <ArrowRight className="ml-2 h-4 w-4" /></Link></Button></div></div>{['provisioning_failed', 'attention_needed'].includes(service.status) && <div className="border-t border-destructive/20 bg-destructive/5 px-5 py-4 text-sm sm:px-6"><div className="flex gap-3"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" /><div><p className="font-medium text-destructive">Provisioning needs attention</p><p className="mt-1 text-muted-foreground">Your hosting setup needs attention. Please contact HostSuite support for help.</p></div></div></div>}{ready && <div className="border-t px-5 py-3 text-xs text-muted-foreground sm:px-6"><CheckCircle2 className="mr-1 inline h-3.5 w-3.5 text-primary" /> Your hosting is active and ready to use{service.provisioned_at ? ` · provisioned ${new Date(service.provisioned_at).toLocaleDateString()}` : ''}.</div>}</CardContent></Card>; })}</section>}


  </div></main>;
}

function Summary({ label, value: amount }: { label: string; value: string }) { return <div className="rounded-2xl border bg-card p-4"><p className="text-xs text-muted-foreground">{label}</p><p className="mt-1 text-2xl font-bold">{amount}</p></div>; }

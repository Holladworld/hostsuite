'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Activity, AlertCircle, ArrowLeft, ExternalLink, Loader2, RefreshCw, ShieldCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { toast } from 'sonner';

type Monitor = {
  serviceInstanceId: string;
  monitorId: string;
  websiteUrl: string;
  friendlyName: string;
  status: string;
  notificationStatus?: string;
  uptimeRatio: number | null;
  responseTime: number | null;
  expiresAt: string | null;
  renewalDueAt: string | null;
  unavailable?: boolean;
};

type Dashboard = { entitled?: boolean; includedInPlan?: boolean; monitors?: Monitor[]; error?: string };

function displayDate(value: string | null) {
  if (!value) return 'Not available';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Not available' : date.toLocaleDateString();
}

function formatDuration(seconds: number | null) {
  if (seconds === null || !Number.isFinite(seconds) || seconds < 0) return '—';
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  if (hours >= 24) return `${Math.floor(hours / 24)}d ${hours % 24}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${minutes}m`;
}

function statusLabel(status: string) {
  const normalized = status.toUpperCase();
  if (normalized === 'UP') return 'Online';
  if (normalized === 'DOWN' || normalized === 'LOOKS_DOWN') return 'Down';
  if (normalized === 'PAUSED') return 'Paused';
  return 'Checking';
}

export default function MonitoringPage() {
  const [dashboard, setDashboard] = useState<Dashboard | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const previousStatuses = useRef<Record<string, string>>({});

  const load = useCallback(async (refresh = false) => {
    if (refresh) setRefreshing(true);
    else setLoading(true);
    setError(null);
    try {
      const response = await fetch('/api/portal/monitoring', { cache: 'no-store' });
      const result = await response.json() as Dashboard;
      if (!response.ok) throw new Error(result.error || 'Unable to load monitoring.');
      const nextStatuses = Object.fromEntries((result.monitors ?? []).map((monitor) => [monitor.serviceInstanceId, monitor.status]));
      if (refresh) {
        for (const monitor of result.monitors ?? []) {
          const previous = previousStatuses.current[monitor.serviceInstanceId];
          if (previous && previous !== monitor.status) {
            if (monitor.status.toUpperCase() === 'UP') toast.success(`${monitor.friendlyName} is back online.`);
            else if (['DOWN', 'LOOKS_DOWN'].includes(monitor.status.toUpperCase())) toast.error(`${monitor.friendlyName} is down.`);
          }
        }
      }
      previousStatuses.current = nextStatuses;
      setDashboard(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load monitoring.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    const interval = window.setInterval(() => {
      if (document.visibilityState === 'visible') void load(true);
    }, 60_000);
    return () => window.clearInterval(interval);
  }, [load]);

  return (
    <div className="min-h-screen bg-background">
      <header className="border-b border-border">
        <div className="mx-auto flex min-h-16 flex-wrap items-center justify-between gap-3 px-4 py-2 sm:px-6 lg:px-8">
          <Link href="/portal/dashboard" className="inline-flex items-center gap-2 text-sm font-medium text-muted-foreground hover:text-foreground"><ArrowLeft className="h-4 w-4" />Back to portal</Link>
          <Link href="/" className="font-display text-lg font-bold tracking-tight">HostSuite</Link>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6 lg:px-8">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div><p className="text-sm font-medium text-primary">Website protection</p><h1 className="mt-1 font-display text-3xl font-bold tracking-tight">Website monitoring</h1><p className="mt-2 max-w-2xl text-sm leading-6 text-muted-foreground">Live availability and incident history for websites covered by an active HostSuite monitoring service.</p></div>
          <Button type="button" variant="outline" onClick={() => void load(true)} disabled={loading || refreshing}><RefreshCw className={refreshing ? 'mr-2 h-4 w-4 animate-spin' : 'mr-2 h-4 w-4'} />Refresh</Button>
        </div>

        {loading ? <div className="flex justify-center py-20"><Loader2 className="h-7 w-7 animate-spin text-primary" /></div>
        : error ? <Card className="mt-8 border-destructive/30"><CardContent className="p-6"><div className="flex items-center gap-2 font-semibold"><AlertCircle className="h-5 w-5 text-destructive" />Monitoring unavailable</div><p className="mt-2 text-sm text-muted-foreground">{error}</p><Button className="mt-4" variant="outline" onClick={() => void load(true)}>Try again</Button></CardContent></Card>
        : (dashboard?.monitors?.length ?? 0) === 0 ? <Card className="mt-8"><CardContent className="p-8 sm:p-10">
          <ShieldCheck className="h-8 w-8 text-primary" />
          <h2 className="mt-4 text-xl font-semibold">{dashboard?.includedInPlan ? 'Monitoring is included in your plan' : 'No active monitoring service'}</h2>
          <p className="mt-2 max-w-2xl text-sm leading-6 text-muted-foreground">{dashboard?.includedInPlan ? 'Your subscription includes monitoring. Contact HostSuite to finish connecting the website you want monitored.' : 'Website monitoring is an optional monthly service. Your dashboard will show website status and incident history after the service is purchased and activated.'}</p>
          {!dashboard?.includedInPlan && <Button asChild className="mt-5"><Link href="/individual-services">Explore individual services</Link></Button>}
        </CardContent></Card>
        : <div className="mt-8 space-y-5">{dashboard?.monitors?.map((monitor) => <Card key={monitor.serviceInstanceId}>
          <CardHeader className="pb-3">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0"><CardTitle className="truncate">{monitor.friendlyName}</CardTitle><CardDescription className="mt-1"><a href={monitor.websiteUrl} target="_blank" rel="noreferrer" className="inline-flex max-w-full items-center gap-1 break-all underline underline-offset-4">{monitor.websiteUrl}<ExternalLink className="h-3.5 w-3.5 shrink-0" /></a></CardDescription></div>
              <span className={`inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-sm font-semibold ${monitor.status.toUpperCase()==='UP'?'border-emerald-500/30 bg-emerald-500/10 text-emerald-700':['DOWN','LOOKS_DOWN'].includes(monitor.status.toUpperCase())?'border-red-500/30 bg-red-500/10 text-red-700':'border-border bg-muted text-muted-foreground'}`}><span className="h-2 w-2 rounded-full bg-current" />{statusLabel(monitor.status)}</span>
            </div>
          </CardHeader>
          <CardContent>
            {monitor.unavailable && <p className="mb-3 text-sm text-amber-700">The monitoring provider could not return the latest status. Try refreshing shortly.</p>}
            {monitor.notificationStatus === 'alert_contact_pending' && <p className="mb-3 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-800">Email alerts are waiting for verification. Check your inbox for the UptimeRobot confirmation email and verify the monitoring alert contact.</p>}
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="rounded-xl bg-muted/40 p-4"><p className="text-xs text-muted-foreground">Uptime ratio</p><p className="mt-1 text-xl font-semibold">{monitor.uptimeRatio === null ? '—' : `${monitor.uptimeRatio}%`}</p></div>
              <div className="rounded-xl bg-muted/40 p-4"><p className="text-xs text-muted-foreground">Current state duration</p><p className="mt-1 text-xl font-semibold">{formatDuration(monitor.currentStateDuration)}</p></div>
              <div className="rounded-xl bg-muted/40 p-4"><p className="text-xs text-muted-foreground">Service expiry</p><p className="mt-1 text-xl font-semibold">{displayDate(monitor.expiresAt)}</p></div>
            </div>
            <div className="mt-5 border-t pt-4">
              <div className="flex items-center gap-2 font-semibold"><Activity className="h-4 w-4 text-primary" />Latest incident</div>
              {monitor.lastIncident ? <div className="mt-2 rounded-lg border p-3 text-sm"><p className="font-medium">{monitor.lastIncident.status.replaceAll('_',' ')}</p><p className="mt-1 text-xs text-muted-foreground">{displayDate(monitor.lastIncident.startedAt)}{monitor.lastIncident.duration !== null ? ` · ${formatDuration(monitor.lastIncident.duration)}` : ''}</p>{monitor.lastIncident.reason && <p className="mt-2 text-sm text-muted-foreground">{monitor.lastIncident.reason}</p>}</div> : <p className="mt-2 text-sm text-muted-foreground">No incident is currently reported by UptimeRobot.</p>}
              <p className="mt-3 text-xs text-muted-foreground">Status refreshes automatically while this page is open. Online/offline changes appear as in-dashboard alerts.</p>
            </div>
          </CardContent>
        </Card>)}</div>}
        <p className="mt-8 text-xs leading-5 text-muted-foreground">Monitoring is available only while an individual monitoring service or an active subscription entitlement is in effect. Availability checks do not guarantee that every part of a website is functioning correctly.</p>
      </main>
    </div>
  );
}

'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowRight, AlertTriangle, Loader2, LogOut, LifeBuoy, Plus, Settings2, UserRound, ShoppingCart, ReceiptText, ShieldCheck, ChevronDown, CircleUserRound } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { supabase, useAuth } from '@/lib/supabase-client';

type Instance = { id: string; service_type: string; service_name: string; status: string; configuration: Record<string, unknown> | null; fulfilment_stage: string | null; expires_at: string | null; renewal_due_at: string | null; auto_renew: boolean };
type ManagedAsset = { id: string; service_type: string; name: string; identifier: string; management_mode: string; status: string; details?: Record<string, unknown> };

function statusLabel(status: string, type: string, stage: string | null) {
  if (type !== 'hosting') return status.replaceAll('_', ' ');
  if (status === 'provisioning_failed' || status === 'attention_needed' || stage === 'failed') return 'Failed';
  if (status === 'active' && stage !== 'purchased' && stage !== 'configuring') return 'Active';
  if (stage === 'awaiting_purchase' || status === 'paid' || status === 'pending_setup') return 'Pending';
  if (stage === 'purchased' || stage === 'configuring' || status === 'provisioning') return 'Processing';
  if (stage === 'connected' || stage === 'completed') return 'Active';
  return 'Processing';
}
function dateLabel(value?: string | null) { return value ? new Date(value).toLocaleDateString('en-NG',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'}) : null; }
function statusTone(status: string, type: string, stage: string | null) {
  const label = statusLabel(status, type, stage);
  if (label === 'Active') return 'border-emerald-500/20 bg-emerald-500/5 text-emerald-700 dark:text-emerald-400';
  if (label === 'Pending' || label === 'Processing') return 'border-amber-500/20 bg-amber-500/5 text-amber-700 dark:text-amber-400';
  if (label === 'Failed' || status === 'disconnected') return 'border-destructive/20 bg-destructive/5 text-destructive';
  return 'border-border bg-muted/30 text-muted-foreground';
}

export function PortalDashboardV3() {
  const { user, loading, signOut } = useAuth();
  const router = useRouter();
  const [instances, setInstances] = useState<Instance[]>([]);
  const [assets, setAssets] = useState<ManagedAsset[]>([]);
  const [dataError, setDataError] = useState(false);
  const [cartCount, setCartCount] = useState(0);
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);

  useEffect(() => {
    const updateCartCount = () => {
      try {
        const value = JSON.parse(sessionStorage.getItem('hostsuite:commerce-cart') || '[]');
        setCartCount(Array.isArray(value) ? value.length : 0);
      } catch { setCartCount(0); }
    };
    updateCartCount();
    window.addEventListener('hostsuite:cart-updated', updateCartCount);
    window.addEventListener('storage', updateCartCount);
    return () => {
      window.removeEventListener('hostsuite:cart-updated', updateCartCount);
      window.removeEventListener('storage', updateCartCount);
    };
  }, []);

  useEffect(() => {
    const path = typeof user?.user_metadata?.avatar_path === 'string' ? user.user_metadata.avatar_path : '';
    if (!path) { setAvatarUrl(null); return; }
    let cancelled = false;
    void supabase.storage.from('hostsuite-avatars').createSignedUrl(path, 60 * 60)
      .then(({ data, error }) => { if (!cancelled) setAvatarUrl(error ? null : data?.signedUrl ?? null); });
    return () => { cancelled = true; };
  }, [user?.id, user?.user_metadata?.avatar_path]);
    if (!user) return;
    void (async () => {
      const [{ data, error }, assetResponse] = await Promise.all([
        supabase.from('service_instances').select('id,service_type,service_name,status,configuration,fulfilment_stage,expires_at,renewal_due_at,auto_renew').eq('user_id', user.id).order('created_at', { ascending: false }),
        fetch('/api/managed-assets').catch(() => null),
      ]);
      setInstances((data as Instance[]) ?? []);
      setDataError(Boolean(error));
      if (assetResponse?.ok) {
        const result = await assetResponse.json() as { assets?: ManagedAsset[] };
        setAssets(result.assets ?? []);
      } else setAssets([]);
    })();
  }, [user]);

  if (loading) return <div className="flex min-h-screen items-center justify-center"><Loader2 className="h-8 w-8 animate-spin text-primary" /></div>;
  if (!user) { router.replace('/portal'); return null; }

  const allServices = [
    ...instances.map((item) => ({ id: item.id, type: item.service_type, name: item.service_name, status: item.status, fulfilmentStage: item.fulfilment_stage, href: `/portal/services/${item.id}`, origin: 'HostSuite', renewalDate: item.expires_at ?? item.renewal_due_at })),
    ...assets.map((item) => ({ id: item.id, type: item.service_type, name: item.name, status: item.status, fulfilmentStage: null, href: `/portal/managed-assets/${item.id}`, origin: item.management_mode === 'hostsuite' ? 'HostSuite' : 'Existing service', renewalDate: typeof item.details?.expiresAt === 'string' ? item.details.expiresAt : typeof item.details?.renewalDueAt === 'string' ? item.details.renewalDueAt : null })),
  ];
  const activeCount = dataError ? null : instances.filter((item) => item.status === 'active').length;
  const attentionCount = dataError ? null : instances.filter((item) => ['paid', 'provisioning', 'provisioning_failed'].includes(item.status)).length + assets.filter((item) => ['attention_needed', 'disconnected'].includes(item.status)).length;
  const today = new Date();
  const upcomingRenewalCount = allServices.filter((item) => { if (!item.renewalDate) return false; const date = new Date(item.renewalDate); const days = (date.getTime()-today.getTime())/86400000; return Number.isFinite(days) && days <= 30; }).length;
  const profileInitials = (String(user.user_metadata?.first_name ?? user.user_metadata?.full_name ?? user.email ?? 'U').trim().charAt(0) + String(user.user_metadata?.last_name ?? '').trim().charAt(0)).toUpperCase() || 'U';

  return <div className="min-h-screen bg-background">
    <header className="border-b bg-background/95 backdrop-blur">
      <div className="mx-auto flex min-h-14 items-center justify-between gap-3 px-4 py-2 sm:px-6 lg:px-8">
        <div className="flex items-center gap-2 lg:hidden">
          <Link href="/portal/dashboard" aria-label="HostSuite dashboard" className="flex items-center gap-2">
            <span className="flex h-7 w-7 items-center justify-center rounded-md bg-primary text-xs font-bold text-primary-foreground">H</span>
            <span className="font-display text-sm font-bold tracking-tight">HostSuite</span>
          </Link>
        </div>
        <div className="hidden lg:block"><span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Client workspace</span></div>
        <div className="ml-auto flex items-center gap-2">
          <span className="hidden max-w-52 truncate text-xs text-muted-foreground sm:block">{user.email}</span>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" className="h-10 gap-2 rounded-full px-1.5 pr-2.5" aria-label="Open account menu">
                <Avatar className="h-8 w-8 border">
                  <AvatarImage src={avatarUrl ?? undefined} alt="Your profile photo" />
                  <AvatarFallback className="bg-primary/10 text-xs font-semibold text-primary">{profileInitials}</AvatarFallback>
                </Avatar>
                <span className="hidden text-sm font-medium sm:inline">My account</span>
                <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-60">
              <DropdownMenuLabel className="max-w-full truncate text-xs font-normal text-muted-foreground">{user.email}</DropdownMenuLabel>
              <DropdownMenuSeparator />
              <DropdownMenuItem asChild><Link href="/portal/profile"><UserRound className="mr-2 h-4 w-4" />Profile & personal details</Link></DropdownMenuItem>
              <DropdownMenuItem asChild><Link href="/portal/profile#verification"><ShieldCheck className="mr-2 h-4 w-4" />Identity verification</Link></DropdownMenuItem>
              <DropdownMenuItem asChild><Link href="/checkout"><ShoppingCart className="mr-2 h-4 w-4" />Cart{cartCount > 0 ? <span className="ml-auto rounded-full bg-primary/10 px-2 py-0.5 text-xs font-semibold text-primary">{cartCount > 99 ? '99+' : cartCount}</span> : null}</Link></DropdownMenuItem>
              <DropdownMenuItem asChild><Link href="/portal/billing#invoices"><ReceiptText className="mr-2 h-4 w-4" />Invoices & receipts</Link></DropdownMenuItem>
              <DropdownMenuItem asChild><Link href="/portal/billing"><CircleUserRound className="mr-2 h-4 w-4" />Payments & subscriptions</Link></DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={async () => { await signOut(); router.push('/portal'); }} className="text-destructive focus:text-destructive"><LogOut className="mr-2 h-4 w-4" />Sign out</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
    </header>

    <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6 lg:px-8">
      <section>
        <p className="text-sm font-medium text-primary">Welcome back</p>
        <h1 className="mt-1 font-display text-3xl font-bold tracking-tight sm:text-4xl">Your business workspace</h1>
        <p className="mt-2 max-w-2xl text-muted-foreground">Manage services you already own, start something new, or get help when something needs attention.</p>
      </section>

      {dataError && <div className="mt-6 flex gap-3 rounded-2xl border border-amber-500/30 bg-amber-500/5 p-4 text-sm"><AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" /><div><p className="font-semibold">We’re having trouble loading your services right now.</p><p className="mt-1 text-muted-foreground">This is a temporary problem on our side. Your account and services have not been changed, and we won’t show made-up service information. Please wait a little while and try again, or ask HostSuite to check it for you.</p></div></div>}

      <section className="mt-7 grid gap-4 md:grid-cols-3">
        <Link href="/portal/services" className="group rounded-2xl border bg-card p-5 transition hover:-translate-y-0.5 hover:border-primary/40 hover:shadow-sm"><div className="flex h-11 w-11 items-center justify-center rounded-xl bg-primary/10 text-primary"><Settings2 className="h-5 w-5" /></div><h2 className="mt-4 font-semibold">Manage what I have</h2><p className="mt-1 text-sm text-muted-foreground">Open hosting, domains, email and websites already connected to your workspace.</p><span className="mt-4 inline-flex items-center text-sm font-medium text-primary">Manage services <ArrowRight className="ml-1 h-4 w-4" /></span></Link>
        <Link href="/portal/hosting" className="group rounded-2xl border border-primary/20 bg-primary/5 p-5 transition hover:-translate-y-0.5 hover:border-primary/40 hover:shadow-sm"><div className="flex h-11 w-11 items-center justify-center rounded-xl bg-background text-primary"><Plus className="h-5 w-5" /></div><h2 className="mt-4 font-semibold">Get started</h2><p className="mt-1 text-sm text-muted-foreground">Buy hosting now or tell us about hosting you already have. You stay in the client workspace.</p><span className="mt-4 inline-flex items-center text-sm font-medium text-primary">Open hosting <ArrowRight className="ml-1 h-4 w-4" /></span></Link>
        <Link href="/portal/support" className="group rounded-2xl border bg-card p-5 transition hover:-translate-y-0.5 hover:border-primary/40 hover:shadow-sm"><div className="flex h-11 w-11 items-center justify-center rounded-xl bg-primary/10 text-primary"><LifeBuoy className="h-5 w-5" /></div><h2 className="mt-4 font-semibold">Ask HostSuite</h2><p className="mt-1 text-sm text-muted-foreground">Hand a technical issue to us instead of figuring it out alone.</p><span className="mt-4 inline-flex items-center text-sm font-medium text-primary">Get help <ArrowRight className="ml-1 h-4 w-4" /></span></Link>
      </section>

      {!dataError && <section className="mt-8 grid gap-3 sm:grid-cols-3"><div className="rounded-2xl border bg-card p-4"><p className="text-xs text-muted-foreground">Services</p><p className="mt-1 text-2xl font-bold">{allServices.length}</p></div><div className="rounded-2xl border bg-card p-4"><p className="text-xs text-muted-foreground">Active</p><p className="mt-1 text-2xl font-bold">{activeCount}</p></div><div className="rounded-2xl border bg-card p-4"><p className="text-xs text-muted-foreground">Needs attention</p><p className="mt-1 text-2xl font-bold">{attentionCount}</p></div><div className="rounded-2xl border bg-card p-4"><p className="text-xs text-muted-foreground">Renewals due / overdue</p><p className="mt-1 text-2xl font-bold">{upcomingRenewalCount}</p></div></section>}

      <section className="mt-10"><div className="flex items-end justify-between gap-4"><div><h2 className="font-display text-xl font-semibold">Your services</h2><p className="mt-1 text-sm text-muted-foreground">Purchased HostSuite services and external services you asked us to manage.</p></div><Button asChild variant="ghost" size="sm"><Link href="/portal/services">View all <ArrowRight className="ml-1 h-4 w-4" /></Link></Button></div>
        {dataError ? <div className="mt-4 rounded-2xl border border-dashed p-8 text-center"><p className="font-medium">Your services will appear here when we reconnect.</p><p className="mt-1 text-sm text-muted-foreground">Nothing has been deleted or changed.</p></div> : allServices.length === 0 ? <div className="mt-4 rounded-2xl border border-dashed p-8"><p className="font-medium">Nothing is connected yet.</p><p className="mt-1 max-w-xl text-sm text-muted-foreground">Start with hosting, or add a domain, website, email or hosting account you already have.</p><div className="mt-4"><Button asChild><Link href="/portal/hosting">Get started <ArrowRight className="ml-2 h-4 w-4" /></Link></Button></div></div> : <div className="mt-4 space-y-2">{allServices.slice(0, 6).map((item) => <Link key={`${item.origin}-${item.id}`} href={item.href} className="flex items-center justify-between gap-4 rounded-2xl border bg-card p-4 transition hover:border-primary/40"><div className="flex min-w-0 items-center gap-3"><div className="h-2 w-2 shrink-0 rounded-full bg-primary"/><div className="min-w-0"><p className="truncate font-medium">{item.name}</p><p className="mt-1 text-xs text-muted-foreground">{item.origin} · {item.type.replaceAll('_', ' ')}{item.renewalDate ? ' · Due ' + dateLabel(item.renewalDate) : (item.type === 'domain' || item.type === 'hosting') ? ' · Renewal date pending' : ''}</p></div></div><Badge variant="outline" className={statusTone(item.status, item.type, item.fulfilmentStage ?? null)}>{statusLabel(item.status, item.type, item.fulfilmentStage ?? null)}</Badge></Link>)}</div>}
      </section>
    </main>
  </div>;
}

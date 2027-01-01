'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { ArrowLeft, Download, FileText, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useAuth } from '@/lib/supabase-client';

type InvoiceData = {
  invoice: { id: string; invoice_number: string; status: string; currency: string; subtotal: number; total: number; payment_fee_total: number; created_at: string; paid_at: string | null };
  order: { id: string; status: string; currency: string; subtotal: number; total: number; provider: string | null; provider_reference: string | null; created_at: string; paid_at: string | null; discount_total: number; credit_total: number; tax_total: number; payment_fee_total: number };
  items: Array<{ id: string; product_name: string; quantity: number; unit_price: number; total: number; discount_total: number }>;
  customer: { name: string; email: string; phone: string };
  business: { name: string; registrationNumber: string; address: string; city: string; state: string; postalCode: string; country: string };
  subscription: { serviceName: string; interval: string; status: string; autoRenew: boolean; periodStart: string | null; periodEnd: string | null; nextRenewalAt: string | null } | null;
};

const money = (currency: string, value: number) => `${currency} ${Number(value ?? 0).toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const date = (value: string | null) => value ? new Date(value).toLocaleDateString() : 'Not recorded';
const statusTone = (status: string) => status === 'paid' ? 'border-emerald-500/20 bg-emerald-500/5 text-emerald-700 dark:text-emerald-400' : status === 'failed' || status === 'void' ? 'border-destructive/20 bg-destructive/5 text-destructive' : 'border-amber-500/20 bg-amber-500/5 text-amber-700 dark:text-amber-400';

export default function InvoiceDetailPage() {
  const params = useParams<{ id: string }>();
  const invoiceId = params.id;
  const { user, session, loading: authLoading } = useAuth();
  const [data, setData] = useState<InvoiceData | null>(null);
  const [loading, setLoading] = useState(true);
  const [downloading, setDownloading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (authLoading) return;
    if (!user || !session?.access_token || !invoiceId) { setLoading(false); return; }
    let cancelled = false;
    setLoading(true);
    void fetch(`/api/billing/invoices/${encodeURIComponent(invoiceId)}`, {
      cache: 'no-store',
      headers: { Authorization: `Bearer ${session.access_token}` },
    }).then(async (response) => {
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Invoice could not be loaded.');
      if (!cancelled) setData(result as InvoiceData);
    }).catch((loadError) => {
      if (!cancelled) setError(loadError instanceof Error ? loadError.message : 'Invoice could not be loaded.');
    }).finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [user, session?.access_token, invoiceId, authLoading]);

  async function downloadPdf() {
    if (!session?.access_token) return;
    setDownloading(true);
    setError('');
    try {
      const response = await fetch(`/api/billing/invoices/${encodeURIComponent(invoiceId)}/pdf`, {
        headers: { Authorization: `Bearer ${session.access_token}` },
        cache: 'no-store',
      });
      if (!response.ok) throw new Error('We could not download this invoice. Please try again.');
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `HostSuite-${data?.invoice.invoice_number || 'invoice'}.pdf`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (downloadError) {
      setError(downloadError instanceof Error ? downloadError.message : 'We could not download this invoice.');
    } finally { setDownloading(false); }
  }

  if (loading) return <div className="flex min-h-screen items-center justify-center"><Loader2 className="h-7 w-7 animate-spin text-primary" /></div>;
  if (!data) return <main className="mx-auto max-w-3xl px-4 py-12"><Link href="/portal/billing" className="inline-flex items-center gap-2 text-sm text-muted-foreground"><ArrowLeft className="h-4 w-4" /> Back to billing</Link><p className="mt-8 text-sm text-destructive">{error || 'Invoice not found.'}</p></main>;

  const { invoice, order, items, customer, business, subscription } = data;
  const businessAddress = [business.address, business.city, business.state, business.postalCode, business.country].filter(Boolean).join(', ');

  return <main className="min-h-screen bg-background">
    <header className="border-b"><div className="mx-auto flex min-h-16 max-w-5xl items-center justify-between gap-3 px-4 sm:px-6"><Link href="/portal/billing" className="inline-flex items-center gap-2 text-sm font-medium text-muted-foreground hover:text-foreground"><ArrowLeft className="h-4 w-4" /> Back to billing</Link><span className="font-display text-sm font-semibold">HostSuite</span></div></header>
    <div className="mx-auto max-w-5xl px-4 py-8 sm:px-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div><p className="text-sm font-medium text-primary">Billing document</p><h1 className="mt-1 font-display text-3xl font-bold tracking-tight">Invoice</h1><p className="mt-2 text-sm text-muted-foreground">{invoice.invoice_number} · Issued {date(invoice.created_at)}</p></div>
        <div className="flex items-center gap-3"><Badge variant="outline" className={statusTone(invoice.status)}>{invoice.status.replaceAll('_', ' ')}</Badge><Button onClick={() => void downloadPdf()} disabled={downloading}>{downloading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Download className="mr-2 h-4 w-4" />}{downloading ? 'Preparing PDF…' : 'Download PDF'}</Button></div>
      </div>
      {error && <p role="alert" className="mt-4 text-sm text-destructive">{error}</p>}
      <Card className="mt-6"><CardHeader><CardTitle className="flex items-center gap-2"><FileText className="h-5 w-5 text-primary" /> Invoice details</CardTitle></CardHeader><CardContent className="space-y-7">
        <div className="grid gap-6 sm:grid-cols-2">
          <section><h2 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Customer</h2><p className="mt-2 font-medium">{customer.name || 'Customer'}</p><p className="mt-1 text-sm text-muted-foreground">{customer.email}</p>{customer.phone && <p className="mt-1 text-sm text-muted-foreground">{customer.phone}</p>}</section>
          <section><h2 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Business details</h2><p className="mt-2 font-medium">{business.name || 'Individual customer'}</p>{business.registrationNumber && <p className="mt-1 text-sm text-muted-foreground">Registration no. {business.registrationNumber}</p>}{businessAddress && <p className="mt-1 text-sm text-muted-foreground">{businessAddress}</p>}{!business.name && <p className="mt-2 text-xs text-muted-foreground">No business details have been added to this account.</p>}</section>
        </div>
        <section><h2 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Purchased products & services</h2><div className="mt-3 overflow-x-auto rounded-xl border"><table className="w-full min-w-[560px] text-sm"><thead className="bg-muted/40 text-left text-xs text-muted-foreground"><tr><th className="px-4 py-3 font-medium">Description</th><th className="px-4 py-3 text-right font-medium">Quantity</th><th className="px-4 py-3 text-right font-medium">Unit price</th><th className="px-4 py-3 text-right font-medium">Line total</th></tr></thead><tbody>{items.map((item) => <tr key={item.id} className="border-t"><td className="px-4 py-3 font-medium">{item.product_name}</td><td className="px-4 py-3 text-right tabular-nums">{Number(item.quantity).toLocaleString()}</td><td className="px-4 py-3 text-right tabular-nums">{money(invoice.currency, Number(item.unit_price))}</td><td className="px-4 py-3 text-right tabular-nums">{money(invoice.currency, Number(item.total))}</td></tr>)}</tbody></table></div></section>
        <div className="grid gap-6 sm:grid-cols-2">
          <section><h2 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Payment</h2><dl className="mt-3 space-y-2 text-sm"><div className="flex justify-between gap-3"><dt className="text-muted-foreground">Provider</dt><dd className="font-medium">{order.provider || 'Not recorded'}</dd></div><div className="flex justify-between gap-3"><dt className="text-muted-foreground">Transaction reference</dt><dd className="max-w-[65%] break-all text-right font-medium">{order.provider_reference || 'Not recorded'}</dd></div><div className="flex justify-between gap-3"><dt className="text-muted-foreground">Payment date</dt><dd className="font-medium">{date(order.paid_at)}</dd></div><div className="flex justify-between gap-3"><dt className="text-muted-foreground">Payment status</dt><dd className="font-medium capitalize">{order.status.replaceAll('_', ' ')}</dd></div></dl></section>
          <section><h2 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Amount summary</h2><dl className="mt-3 space-y-2 text-sm"><div className="flex justify-between gap-3"><dt className="text-muted-foreground">Subtotal</dt><dd>{money(invoice.currency, Number(order.subtotal))}</dd></div><div className="flex justify-between gap-3"><dt className="text-muted-foreground">Discount</dt><dd>-{money(invoice.currency, Number(order.discount_total))}</dd></div><div className="flex justify-between gap-3"><dt className="text-muted-foreground">Tax</dt><dd>{money(invoice.currency, Number(order.tax_total))}</dd></div><div className="flex justify-between gap-3"><dt className="text-muted-foreground">Credits</dt><dd>-{money(invoice.currency, Number(order.credit_total))}</dd></div><div className="flex justify-between gap-3"><dt className="text-muted-foreground">Checkout fee</dt><dd>{money(invoice.currency, Number(order.payment_fee_total))}</dd></div><div className="flex justify-between gap-3 border-t pt-3 text-base font-semibold"><dt>{order.status === 'paid' ? 'Total paid' : 'Invoice total'}</dt><dd>{money(invoice.currency, Number(order.total))}</dd></div></dl></section>
        </div>
        {subscription && <section className="rounded-xl border bg-muted/20 p-4"><h2 className="font-semibold">Subscription period</h2><p className="mt-2 text-sm text-muted-foreground">{subscription.serviceName} · {subscription.interval}</p><div className="mt-3 grid gap-3 text-sm sm:grid-cols-3"><div><p className="text-xs text-muted-foreground">Period starts</p><p className="mt-1 font-medium">{date(subscription.periodStart)}</p></div><div><p className="text-xs text-muted-foreground">Period ends</p><p className="mt-1 font-medium">{date(subscription.periodEnd)}</p></div><div><p className="text-xs text-muted-foreground">{subscription.autoRenew ? "Next renewal" : "Paid-through date"}</p><p className="mt-1 font-medium">{date(subscription.nextRenewalAt)}</p></div></div></section>}
        <p className="border-t pt-4 text-xs text-muted-foreground">HostSuite by Vobels Limited · Thank you for your business.</p>
      </CardContent></Card>
    </div>
  </main>;
}

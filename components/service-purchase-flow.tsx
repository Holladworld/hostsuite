'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, ArrowRight, Check, Loader2, Mail, Search, Server, Globe, WandSparkles } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { useAuth } from '@/lib/supabase-client';
import { toast } from 'sonner';
import { calculateCheckoutFee, type CheckoutFeeRule } from '@/lib/billing/checkout-fee';
import { customerMessages } from '@/lib/customer-messages';

type Product = { id: string; name: string; description: string | null; product_type: string; billing_mode: string; currency: string; price: number; interval?: string | null; checkoutAvailable?: boolean; checkoutMessage?: string | null; providerReady?: boolean; manualFulfilmentAvailable?: boolean; setupKind?: string; accountLimit?: number | null; resources?: Record<string, number> };

type ServiceType = 'hosting' | 'domain' | 'email' | 'website';
type ManagementMode = 'self' | 'hostsuite' | 'help';
type Props = { service: ServiceType; managementMode?: ManagementMode; initialPlanId?: string; initialDomain?: string; initialPrice?: number };

type DomainContactState = {
  firstname: string; lastname: string; email: string; phonenumber: string;
  address1: string; address2: string; city: string; state: string; zipcode: string; country: string;
};

const emptyContact: DomainContactState = { firstname: '', lastname: '', email: '', phonenumber: '', address1: '', address2: '', city: '', state: '', zipcode: '', country: 'Nigeria' };
const copy: Record<ServiceType, { title: string; subtitle: string; icon: typeof Server; needsDomain?: boolean }> = {
  hosting: { title: 'Get your hosting', subtitle: 'Choose a hosting plan, then tell us which domain it should use.', icon: Server, needsDomain: true },
  domain: { title: 'Register your domain', subtitle: 'Complete the details for the domain you selected.', icon: Globe },
  email: { title: 'Set up business email', subtitle: 'Choose your mailbox plan and tell us which addresses you want.', icon: Mail, needsDomain: true },
  website: { title: 'Start your website', subtitle: 'Choose how you want to build it, then connect a domain when you are ready.', icon: WandSparkles },
};

export function ServicePurchaseFlow({ service, managementMode = 'self', initialPlanId, initialDomain = '', initialPrice }: Props) {
  const { user } = useAuth();
  const router = useRouter();
  const [products, setProducts] = useState<Product[]>([]);
  const [catalogMessage, setCatalogMessage] = useState('');
  const [checkoutFeeRule, setCheckoutFeeRule] = useState<CheckoutFeeRule | null>(null);
  const [paymentProviders, setPaymentProviders] = useState<Array<'paystack' | 'flutterwave'>>([]);
  const [paymentProvider, setPaymentProvider] = useState<'paystack' | 'flutterwave'>('paystack');
  const [selected, setSelected] = useState<Product | null>(null);
  const [hostingOptions, setHostingOptions] = useState<Product[]>([]);
  const [setupOptions, setSetupOptions] = useState<Product[]>([]);
  const [hostingId, setHostingId] = useState('');
  const [emailSetupId, setEmailSetupId] = useState('');
  const [wordpressSetupId, setWordpressSetupId] = useState('');
  const [emailSetupAddresses, setEmailSetupAddresses] = useState('');
  const [helpRequested, setHelpRequested] = useState(false);
  const [selectedManagementMode, setSelectedManagementMode] = useState<ManagementMode>(managementMode);
  const [domain, setDomain] = useState(initialDomain);
  const [domainQuotedPrice, setDomainQuotedPrice] = useState<number | undefined>(initialPrice);
  const [domainMode, setDomainMode] = useState<'existing' | 'new'>('existing');
  const [emailAddresses, setEmailAddresses] = useState<string[]>(['']);
  const [query, setQuery] = useState(initialDomain);
  const [searched, setSearched] = useState(false);
  const [availability, setAvailability] = useState<boolean | null>(initialPlanId && initialDomain ? true : null);
  const [availabilityError, setAvailabilityError] = useState('');
  const [contact, setContact] = useState<DomainContactState>(emptyContact);
  const [step, setStep] = useState(1);
  const [busy, setBusy] = useState(false);
  const checkoutIdempotency = useRef<{ fingerprint: string; key: string } | null>(null);
  const info = copy[service];
  const Icon = info.icon;

  useEffect(() => {
    void (async () => {
      try {
        const response = await fetch(`/api/billing/catalog?service=${encodeURIComponent(service)}`, { cache: 'no-store' });
        const result = await response.json() as { products?: Product[]; hostingOptions?: Product[]; setupOptions?: Product[]; managedPlans?: Product[]; availabilityMessage?: string | null; checkoutAvailabilityMessage?: string | null; checkoutFee?: CheckoutFeeRule; paymentProviders?: Array<'paystack' | 'flutterwave'>; error?: string };
        if (!response.ok) throw new Error(customerMessages.plansUnavailable);
        const loadedProducts = result.products ?? [];
        // A domain search has already selected one exact extension. Keep that
        // product attached to the requested domain instead of showing the
        // entire catalogue of unrelated TLDs on the next page.
        const relevantProducts = service === 'domain' && initialPlanId
          ? loadedProducts.filter((item) => item.id === initialPlanId)
          : loadedProducts;
        const pricedProducts = relevantProducts.map((item) => item.id === initialPlanId && initialPrice !== undefined ? { ...item, price: initialPrice } : item);
        setProducts(pricedProducts);
        setHostingOptions(result.hostingOptions ?? []);
        setSetupOptions(result.setupOptions ?? []);
        setCatalogMessage(customerMessages.plansUnavailable);
        setCheckoutFeeRule(result.checkoutFee ?? null);
        const availablePaymentProviders = result.paymentProviders ?? [];
        setPaymentProviders(availablePaymentProviders);
        if (availablePaymentProviders.length) setPaymentProvider(availablePaymentProviders[0]);
        if (initialPlanId) {
          setSelected(pricedProducts.find((item) => item.id === initialPlanId) ?? null);
          if (service === 'domain') setStep(2);
        }
      } catch {
        toast.error(customerMessages.plansUnavailable);
      }
    })();
  }, [service, initialPlanId, initialPrice]);

  const suggestions = useMemo(() => {
    const raw = query.trim().toLowerCase().replace(/[^a-z0-9-]/g, '');
    if (!raw) return [];
    return [`${raw}hq.com`, `get${raw}.com`, `${raw}online.ng`];
  }, [query]);

  async function checkAvailability() {
    const value = query.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/$/, '');
    if (!value || !value.includes('.')) return toast.error('Enter a complete domain name, such as mybusiness.com.');
    setSearched(true); setAvailability(null); setAvailabilityError(''); setDomain(value);
    try {
      const response = await fetch(`/api/domains/search?domain=${encodeURIComponent(value)}`, { cache: 'no-store' });
      const result = await response.json() as { results?: Array<{ domain: string; available: boolean | null; message: string | null }>; error?: string; message?: string };
      if (!response.ok) throw new Error(customerMessages.domainCheckFailed);
      const exact = result.results?.find((item) => item.domain.toLowerCase() === value);
      if (!exact || typeof exact.available !== 'boolean') throw new Error(customerMessages.domainCheckFailed);
      if (service === 'domain' && exact.available === true) {
        const quoteResponse = await fetch(`/api/domains/checkout-quote?domain=${encodeURIComponent(value)}`, { cache: 'no-store' });
        const quote = await quoteResponse.json() as { purchaseReady?: boolean; product?: Product; message?: string };
        if (!quoteResponse.ok || !quote.purchaseReady || !quote.product) throw new Error(customerMessages.domainPriceUnavailable);
        setDomainQuotedPrice(quote.product.price);
        setProducts((current) => current.map((item) => item.id === quote.product!.id ? { ...item, price: quote.product!.price } : item));
        setSelected((current) => current?.id === quote.product!.id ? { ...current, price: quote.product!.price } : current);
      }
      setAvailability(exact.available);
    } catch {
      if (service === 'domain') setAvailability(null);
      setAvailabilityError(customerMessages.domainCheckFailed);
    }
  }

  function buildCheckoutMetadata(): Record<string, unknown> {
    const cleanDomain = domain.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/$/, '');
    const addresses = emailAddresses.map((value) => value.trim()).filter(Boolean);
    return {
      serviceType: service,
      managementMode: selectedManagementMode,
      mode: service === 'domain' ? 'new' : domainMode,
      domain: cleanDomain || undefined,
      domainSource: service === 'domain' ? 'new' : domainMode,
      emailAddresses: addresses,
      searchQuery: service === 'domain' ? query.trim() : undefined,
      requestedDomain: service === 'domain' ? cleanDomain : undefined,
      expectedDomainPrice: service === 'domain' ? domainQuotedPrice : undefined,
      domainContact: service === 'domain' ? contact : undefined,
    };
  }

  function addToBasket() {
    if (!selected) return;
    try {
      const current = JSON.parse(sessionStorage.getItem('hostsuite:commerce-cart') || '[]') as Array<{ productId: string }>;
      const item = { productId: selected.id, service, metadata: buildCheckoutMetadata() };
      const next = [...current.filter((entry) => entry?.productId !== selected.id), item];
      sessionStorage.setItem('hostsuite:commerce-cart', JSON.stringify(next));
      window.dispatchEvent(new Event('hostsuite:cart-updated'));
      toast.success('Added to your basket.');
      router.push('/checkout');
    } catch {
      toast.error('We could not save this item to your basket. Please try again.');
    }
  }

  async function checkout() {
    if (!selected) return;
    const metadata = buildCheckoutMetadata();
    const selectedSetup = setupOptions.filter((product) => product.id === emailSetupId || product.id === wordpressSetupId);
    const productIds = [selected.id, ...(hostingId ? [hostingId] : []), ...selectedSetup.map((product) => product.id)];
    const itemMetadata: Record<string, Record<string, unknown>> = { [selected.id]: { ...metadata, ...(helpRequested ? { managementMode: 'help' } : {}) } };
    if (hostingId) itemMetadata[hostingId] = { serviceType: 'hosting', managementMode: selectedManagementMode, mode: 'new', domain: domain.trim().toLowerCase() };
    for (const product of selectedSetup) {
      const setupMeta: Record<string, unknown> = { domain: domain.trim().toLowerCase(), managementMode: helpRequested ? 'help' : 'self' };
      if (product.setupKind === 'email_setup') setupMeta.emailAddresses = emailSetupAddresses.split(/[\r\n,;]+/).map((value) => value.trim().toLowerCase()).filter(Boolean);
      itemMetadata[product.id] = setupMeta;
    }

    if (!user) {
      try {
        const current = JSON.parse(sessionStorage.getItem('hostsuite:commerce-cart') || '[]') as Array<{ productId: string }>;
        const additions = productIds.map((productId) => ({
          productId,
          service: productId === selected.id ? service : productId === hostingId ? 'hosting' : 'domain',
          metadata: itemMetadata[productId],
        }));
        const next = [...current.filter((entry) => !productIds.includes(entry?.productId)), ...additions];
        sessionStorage.setItem('hostsuite:commerce-cart', JSON.stringify(next));
        router.push(`/portal?next=${encodeURIComponent('/checkout')}`);
      } catch {
        toast.error('We could not preserve your checkout. Please try again.');
      }
      return;
    }
    setBusy(true);
    try {
      const checkoutInput = { productIds, metadata: itemMetadata, paymentProvider };
      const fingerprint = JSON.stringify(checkoutInput);
      if (!checkoutIdempotency.current || checkoutIdempotency.current.fingerprint !== fingerprint) {
        checkoutIdempotency.current = { fingerprint, key: crypto.randomUUID() };
      }
      const headers: Record<string, string> = { 'Content-Type': 'application/json', 'idempotency-key': checkoutIdempotency.current.key };
      if (service === 'domain' && domainQuotedPrice !== undefined) headers['x-domain-quoted-price'] = String(domainQuotedPrice);
      const response = await fetch('/api/billing/initialize', { method: 'POST', headers, body: JSON.stringify(checkoutInput) });
      const result = await response.json() as { authorizationUrl?: string; error?: string; orderId?: string };
      if (!response.ok || !result.authorizationUrl) {
        if (response.status === 502) checkoutIdempotency.current = null;
        throw new Error(result.error || customerMessages.paymentStartFailed);
      }
      window.location.assign(result.authorizationUrl);
    } catch (error) { toast.error(error instanceof Error ? error.message : customerMessages.paymentStartFailed); setBusy(false); }
  }

  function next() {
    if (step === 1 && !selected) return toast.error('Choose a plan first.');
    if (step === 2 && service === 'hosting' && selectedManagementMode === 'self' && selected?.providerReady !== true) {
      return toast.error('Self-service hosting is not available until the Truehost package and WHM connection are verified. Choose Managed Hosting by Vobels or try again later.');
    }
    if (step === 2 && service === 'domain' && hostingId && selectedManagementMode === 'self'
      && hostingOptions.find((product) => product.id === hostingId)?.providerReady !== true) {
      return toast.error('Self-service hosting is not available until the Truehost package and WHM connection are verified. Choose Managed Hosting by Vobels or remove hosting from this order.');
    }
    if (step === 2 && (info.needsDomain && !domain.trim())) return toast.error('Enter the domain you want to use.');
    if (step === 2 && service === 'domain') {
      if (!domain.trim()) return toast.error('Search for the domain you want to register.');
      if (availability !== true) return toast.error(availability === false ? 'Choose an available domain.' : 'Verify domain availability first.');
      const missing = Object.entries(contact).some(([key, value]) => key !== 'address2' && !value.trim());
      if (missing) return toast.error('Complete the domain registrant details.');
      if (emailSetupId && !emailSetupAddresses.trim()) return toast.error('Enter the email addresses you want us to set up.');
    }
    setStep((value) => Math.min(value + 1, 3));
  }

  const managementLabel = selectedManagementMode === 'hostsuite' ? 'Managed Hosting by Vobels' : selectedManagementMode === 'help' ? 'HostSuite assistance' : 'Self-service hosting';
  const selectedAddOns = [hostingOptions.find((product) => product.id === hostingId), setupOptions.find((product) => product.id === emailSetupId), setupOptions.find((product) => product.id === wordpressSetupId)].filter((product): product is Product => Boolean(product));
  const subtotal = (selected ? Number(selected.price) : 0) + selectedAddOns.reduce((sum, product) => sum + Number(product.price), 0);
  const checkoutFeeAmount = calculateCheckoutFee(subtotal, checkoutFeeRule);
  const payableTotal = subtotal + checkoutFeeAmount;
  const formatAmount = (amount: number) => new Intl.NumberFormat('en-NG', { style: 'currency', currency: selected?.currency ?? 'NGN', maximumFractionDigits: 2 }).format(amount);
  const contactInput = (key: keyof DomainContactState, placeholder: string) => <Input value={contact[key]} onChange={(e) => setContact((current) => ({ ...current, [key]: e.target.value }))} placeholder={placeholder} />;

  return <main className="min-h-screen bg-background px-4 py-10 sm:px-6 lg:px-8"><div className="mx-auto max-w-4xl">
    <Link href={service === 'hosting' ? '/hosting' : service === 'domain' ? '/domains' : '/portal/services'} className="inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="h-4 w-4" /> Back</Link>
    <div className="mt-8 flex items-start gap-4"><div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-primary/10 text-primary"><Icon className="h-6 w-6" /></div><div><p className="text-sm font-medium text-primary">HostSuite {info.title.toLowerCase()}</p><h1 className="font-display text-3xl font-bold tracking-tight sm:text-4xl">{info.title}</h1><p className="mt-2 max-w-2xl text-muted-foreground">{info.subtitle}</p><Badge variant="outline" className="mt-3">{managementLabel}</Badge></div></div>
    <div className="mt-8 flex items-center gap-2 text-xs font-medium text-muted-foreground"><Badge variant={step >= 1 ? 'default' : 'outline'}>1 Plan</Badge><span>→</span><Badge variant={step >= 2 ? 'default' : 'outline'}>2 Configure</Badge><span>→</span><Badge variant={step >= 3 ? 'default' : 'outline'}>3 Review & pay</Badge></div>
    {step === 1 && <section className="mt-6"><Card><CardHeader><CardTitle>Choose your plan</CardTitle><CardDescription>Choose the plan that best suits your needs.</CardDescription></CardHeader><CardContent><div className="grid gap-4 sm:grid-cols-2">{products.map((product) => <button key={product.id} type="button" onClick={() => setSelected(product)} className={`rounded-2xl border p-5 text-left transition ${selected?.id === product.id ? 'border-primary ring-2 ring-primary/20' : 'border-border hover:border-primary/40'}`}><div className="flex items-start justify-between gap-4"><div><p className="font-semibold">{product.name}</p><p className="mt-1 text-sm text-muted-foreground">{product.description}</p></div>{selected?.id === product.id && <Check className="h-5 w-5 text-primary" />}</div><p className="mt-5 text-2xl font-bold">{product.currency} {Number(product.price).toLocaleString()}<span className="text-sm font-normal text-muted-foreground">{product.billing_mode === 'subscription' ? ` / ${product.interval}` : ''}</span></p>{product.checkoutAvailable === false && <p className="mt-3 text-sm text-amber-700">{'Online checkout is temporarily unavailable for this plan.'}</p>}</button>)}</div>{products.length === 0 && <div className="rounded-xl border border-dashed p-6 text-sm text-muted-foreground">{catalogMessage || `There are no ${service} plans available right now. Please check back shortly.`}</div>}<Button className="mt-6 gap-2" disabled={!selected || selected.checkoutAvailable === false} onClick={next}>Continue <ArrowRight className="h-4 w-4" /></Button></CardContent></Card></section>}
    {step === 2 && <section className="mt-6 space-y-5">
      {(service === 'hosting' || (service === 'domain' && Boolean(hostingId))) && <Card><CardHeader><CardTitle>Who should manage the hosting?</CardTitle><CardDescription>Choose how you want your hosting prepared and managed.</CardDescription></CardHeader><CardContent className="grid gap-3 sm:grid-cols-2">
        <button type="button" disabled={(service === 'hosting' ? selected?.providerReady : hostingOptions.find((product) => product.id === hostingId)?.providerReady) !== true} onClick={() => setSelectedManagementMode('self')} className={`rounded-xl border p-4 text-left disabled:cursor-not-allowed disabled:opacity-50 ${selectedManagementMode === 'self' ? 'border-primary ring-2 ring-primary/20' : 'border-border'}`}><p className="font-semibold">Self-service hosting</p><p className="mt-1 text-sm text-muted-foreground">{(service === 'hosting' ? selected?.providerReady : hostingOptions.find((product) => product.id === hostingId)?.providerReady) === true ? 'HostSuite prepares your hosting account and adds your cPanel access to your portal.' : 'Unavailable until the Truehost package and WHM connection pass live verification.'}</p></button>
        <button type="button" onClick={() => setSelectedManagementMode('hostsuite')} className={`rounded-xl border p-4 text-left ${selectedManagementMode === 'hostsuite' ? 'border-primary ring-2 ring-primary/20' : 'border-border'}`}><p className="font-semibold">Managed Hosting by Vobels</p><p className="mt-1 text-sm text-muted-foreground">We source, purchase, configure and manage the hosting for you. Track the service and open your cPanel from HostSuite.</p></button>
      </CardContent></Card>}
      <Card><CardHeader><CardTitle>{service === 'domain' ? (initialPlanId && initialDomain ? 'Your selected domain' : 'Find your domain') : 'Connect your domain'}</CardTitle><CardDescription>{service === 'domain' ? (initialPlanId && initialDomain ? 'You chose this domain from the available options. We have confirmed its current availability and registration price.' : 'Search for the domain you want to register.') : 'Connect a domain that is already registered. If you need one, register it separately first.'}</CardDescription></CardHeader><CardContent>{service === 'domain' ? (initialPlanId && initialDomain ? <div className="rounded-xl border p-4"><div className="flex items-center gap-2 text-sm font-medium text-emerald-700"><Check className="h-4 w-4" /> Availability and registration price confirmed</div><p className="mt-2 break-all text-lg font-semibold">{initialDomain}</p><p className="mt-1 text-sm text-muted-foreground">You can now enter the contact details for registration.</p></div> : <><div className="flex gap-2"><Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="mybusiness.com"/><Button type="button" variant="outline" onClick={() => void checkAvailability()} disabled={!query.trim()}><Search className="mr-2 h-4 w-4" /> Check availability</Button></div>{searched && <div className={`mt-4 rounded-xl border p-4 text-sm ${availability === true ? 'border-emerald-500/30 bg-emerald-500/5' : availability === false ? 'border-amber-500/30 bg-amber-500/5' : 'border-border bg-muted/30'}`}><p className="font-medium">{availability === true ? `${domain} appears available.` : availability === false ? `${domain} is not available.` : 'We could not confirm availability.'}</p><p className="mt-1 text-muted-foreground">{availabilityError || 'We will confirm the domain again before you pay. Availability can change until registration is completed.'}</p></div>}{suggestions.length > 0 && <div className="mt-5"><p className="text-sm font-medium">Other suggestions</p><div className="mt-2 flex flex-wrap gap-2">{suggestions.map((suggestion) => <button key={suggestion} type="button" onClick={() => { setQuery(suggestion); setDomain(suggestion); setAvailability(null); setSearched(false); }} className="rounded-full border px-3 py-1.5 text-sm hover:border-primary">{suggestion}</button>)}</div><p className="mt-2 text-xs text-muted-foreground">Suggestions are generated names. Check each one before selecting it.</p></div>}</>) : <><div className="grid gap-3 sm:grid-cols-2"><button type="button" onClick={() => setDomainMode('existing')} className={`rounded-xl border p-4 text-left ${domainMode === 'existing' ? 'border-primary ring-2 ring-primary/20' : ''}`}><p className="font-semibold">I already have a domain</p><p className="mt-1 text-xs text-muted-foreground">Use an existing domain with this service.</p></button><Link href="/domains" className="rounded-xl border p-4 text-left transition hover:border-primary/50"><p className="font-semibold">Need a domain?</p><p className="mt-1 text-xs text-muted-foreground">Register it separately, then return here to connect it.</p></Link></div><div className="mt-4"><label className="text-sm font-medium">Domain name</label><Input className="mt-2" value={domain} onChange={(e) => setDomain(e.target.value)} placeholder="mybusiness.com" /></div></>}</CardContent></Card>
      {service === 'domain' && availability === true && <Card><CardHeader><CardTitle>Your contact details</CardTitle><CardDescription>Please fill in your details for domain registration. We will use this information to register the domain after your payment is confirmed.</CardDescription></CardHeader><CardContent><div className="grid gap-3 sm:grid-cols-2">{contactInput('firstname', 'First name')}{contactInput('lastname', 'Last name')}{contactInput('email', 'Email address')}{contactInput('phonenumber', 'Phone number')}{contactInput('address1', 'Street address')}{contactInput('address2', 'Address line 2 (optional)')}{contactInput('city', 'City')}{contactInput('state', 'State')}{contactInput('zipcode', 'Postal code')}{contactInput('country', 'Country')}</div></CardContent></Card>}
      {service === 'domain' && availability === true && <Card className="border-primary/20"><CardHeader><CardTitle>You may also add</CardTitle><CardDescription>Choose any extra services you want us to prepare with this domain. Email setup requires this domain.</CardDescription></CardHeader><CardContent className="space-y-4"><div><label className="text-sm font-medium">Hosting package</label><select value={hostingId} onChange={(event) => setHostingId(event.target.value)} className="mt-2 h-11 w-full rounded-md border border-input bg-background px-3 text-sm"><option value="">No hosting for now</option>{hostingOptions.map((product) => <option key={product.id} value={product.id}>{product.name} — ₦{Number(product.price).toLocaleString()}/year</option>)}</select><p className="mt-1 text-xs text-muted-foreground">Hosting includes its listed email account allowance and standard hosting features.</p></div><div><label className="text-sm font-medium">Email setup</label><select value={emailSetupId} onChange={(event) => setEmailSetupId(event.target.value)} className="mt-2 h-11 w-full rounded-md border border-input bg-background px-3 text-sm"><option value="">No email setup</option>{setupOptions.filter((product) => product.setupKind === 'email_setup').map((product) => <option key={product.id} value={product.id}>{product.name} — ₦{Number(product.price).toLocaleString()}</option>)}</select>{emailSetupId && <Input className="mt-2" value={emailSetupAddresses} onChange={(event) => setEmailSetupAddresses(event.target.value)} placeholder="hello@yourdomain.com, sales@yourdomain.com" />}<p className="mt-1 text-xs text-muted-foreground">One-time setup fee only. Your hosting plan’s email account allowance is not charged again.</p></div><div><label className="text-sm font-medium">WordPress installation</label><select value={wordpressSetupId} onChange={(event) => setWordpressSetupId(event.target.value)} className="mt-2 h-11 w-full rounded-md border border-input bg-background px-3 text-sm"><option value="">No WordPress setup</option>{setupOptions.filter((product) => product.setupKind?.startsWith('wordpress')).map((product) => <option key={product.id} value={product.id}>{product.name} — ₦{Number(product.price).toLocaleString()}</option>)}</select><p className="mt-1 text-xs text-muted-foreground">Manual installation by HostSuite; one-time setup.</p></div><label className="flex items-start gap-3 rounded-xl border p-3 text-sm"><input type="checkbox" checked={helpRequested} onChange={(event) => setHelpRequested(event.target.checked)} className="mt-1"/><span><strong className="block">I need HostSuite assistance</strong><span className="text-xs text-muted-foreground">We’ll include this in your paid order and contact you about the selected setup.</span></span></label></CardContent></Card>}
      {service === 'email' && <Card><CardHeader><CardTitle>Which email addresses do you need?</CardTitle><CardDescription>For example, hello@yourbusiness.com or sales@yourbusiness.com.</CardDescription></CardHeader><CardContent><div className="space-y-2">{emailAddresses.map((address, index) => <Input key={index} value={address} onChange={(e) => setEmailAddresses((current) => current.map((item, i) => i === index ? e.target.value : item))} placeholder="hello@yourbusiness.com" />)}</div><Button type="button" variant="outline" size="sm" className="mt-3" onClick={() => setEmailAddresses((current) => [...current, ''])}>Add another address</Button></CardContent></Card>}
      <div className="flex gap-3"><Button variant="outline" onClick={() => setStep(1)}>Back</Button><Button onClick={next} className="gap-2">Review <ArrowRight className="h-4 w-4" /></Button></div></section>}
    {step === 3 && selected && <section className="mt-6"><Card><CardHeader><CardTitle>Review your order</CardTitle><CardDescription>Check your service details and choose how you would like to pay.</CardDescription></CardHeader><CardContent><div className="space-y-3 rounded-xl border p-4"><div className="flex justify-between gap-4"><span className="text-muted-foreground">Service</span><div className="flex flex-col items-end gap-1 text-right"><strong>{selected.name}</strong><strong>{formatAmount(Number(selected.price))}</strong></div></div><div className="flex justify-between gap-4"><span className="text-muted-foreground">Management</span><strong>{managementLabel}</strong></div><div className="flex justify-between gap-4"><span className="text-muted-foreground">Domain</span><strong>{domain || 'Not specified'}</strong></div>{service === 'domain' && <div><span className="text-muted-foreground">Availability</span><strong className="ml-2">Availability confirmed</strong></div>}{selectedAddOns.map((product) => <div key={product.id} className="flex justify-between gap-4"><span className="text-muted-foreground">{product.name}</span><strong>{formatAmount(Number(product.price))}</strong></div>)}{service === 'domain' && emailSetupId && <div><span className="text-muted-foreground">Email addresses for setup</span><div className="mt-2 break-words text-sm">{emailSetupAddresses}</div></div>}{service === 'email' && <div><span className="text-muted-foreground">Email addresses</span><div className="mt-2 flex flex-wrap gap-2">{emailAddresses.filter(Boolean).map((address) => <Badge key={address} variant="outline">{address}</Badge>)}</div></div>}<div className="flex justify-between gap-4 border-t pt-3"><span className="text-muted-foreground">Service subtotal</span><strong>{formatAmount(subtotal)}</strong></div><div className="flex justify-between gap-4"><span className="text-muted-foreground">Checkout fee ({checkoutFeeRule?.percentageFee ?? 0}%)</span><strong>{formatAmount(checkoutFeeAmount)}</strong></div><div className="flex justify-between gap-4 border-t pt-3"><span className="font-semibold">Total payable</span><strong className="text-xl">{formatAmount(payableTotal)}{selected.billing_mode === 'subscription' ? ` / ${selected.interval}` : ''}</strong></div></div><div className="mt-4 rounded-xl bg-muted/50 p-4 text-sm text-muted-foreground">{user ? 'Your payment will be processed securely by the payment method you select. HostSuite will confirm your payment and prepare your service.' : 'Sign in or create your HostSuite account to continue. Your selected plan and domain will be kept for checkout.'}</div>
      <div className="mt-5"><p className="text-sm font-semibold">Choose payment method</p><div className="mt-3 grid gap-3 sm:grid-cols-2">{paymentProviders.map((provider) => <button key={provider} type="button" onClick={() => setPaymentProvider(provider)} className={`rounded-xl border p-4 text-left transition ${paymentProvider === provider ? 'border-primary ring-2 ring-primary/20' : 'border-border hover:border-primary/40'}`}><span className="font-semibold">{provider === 'paystack' ? 'Paystack' : 'Flutterwave'}</span><span className="mt-1 block text-xs text-muted-foreground">{paymentProvider === provider ? 'Selected' : 'Choose this method'}</span></button>)}</div>{paymentProviders.length === 0 && <p className="mt-2 text-sm text-muted-foreground">Online payment is temporarily unavailable. Please try again later.</p>}</div><div className="mt-6 flex flex-col gap-3 sm:flex-row"><Button variant="outline" onClick={() => setStep(2)} disabled={busy}>Back</Button>{service !== 'domain' && <Button variant="outline" onClick={addToBasket} disabled={busy}>Add to basket</Button>}<Button onClick={() => void checkout()} disabled={busy || paymentProviders.length === 0} className="gap-2">{busy && <Loader2 className="h-4 w-4 animate-spin" />}{user ? 'Buy this service' : 'Sign in to buy this service'}</Button></div></CardContent></Card></section>}
  </div></main>;
}

'use client';

import { FormEvent, useState } from 'react';
import Link from 'next/link';
import { ArrowRight, CheckCircle2, Loader2, Search, XCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

type SearchOption = {
  domain: string;
  tld: string | null;
  status: 'available' | 'registered' | 'indeterminate' | 'pricing_unavailable';
  available: boolean | null;
  price: number | null;
  currency: string;
  productId: string | null;
  checkoutAvailable?: boolean;
  checkoutMessage?: string | null;
  priceEstimated?: boolean;
  priceMessage?: string | null;
  message: string | null;
  isExactMatch?: boolean;
};

export function DomainSearch() {
  const [domain, setDomain] = useState('');
  const [results, setResults] = useState<SearchOption[]>([]);
  const [error, setError] = useState('');
  const [checking, setChecking] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setChecking(true);
    setResults([]);
    setError('');
    try {
      const response = await fetch(`/api/domains/search?domain=${encodeURIComponent(domain)}`, { cache: 'no-store' });
      const data = await response.json() as { results?: SearchOption[]; error?: string };
      if (!response.ok) throw new Error(data.error || 'We could not check that domain right now.');
      setResults(data.results ?? []);
      if (!data.results?.length) setError('No extensions could be confirmed for this search. Try a full domain name or search again later.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'We could not reach the domain search service. Please try again shortly.');
    } finally {
      setChecking(false);
    }
  }

  return (
    <div className="w-full max-w-2xl">
      <form onSubmit={submit} className="flex flex-col gap-3 rounded-2xl border border-white/20 bg-white p-2 shadow-2xl shadow-black/10 sm:flex-row">
        <label htmlFor="domain-search" className="sr-only">Domain name to search</label>
        <div className="flex min-w-0 flex-1 items-center gap-3 px-3">
          <Search className="h-5 w-5 shrink-0 text-[#6D557C]" />
          <Input id="domain-search" value={domain} onChange={(event) => setDomain(event.target.value)} placeholder="yourbusiness or yourbusiness.com" autoCapitalize="none" autoCorrect="off" className="h-12 border-0 px-0 text-base text-[#281A32] shadow-none focus-visible:ring-0" />
        </div>
        <Button type="submit" disabled={checking} className="h-12 rounded-xl bg-[#542477] px-6 text-white hover:bg-[#43205F]">
          {checking ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Search className="mr-2 h-4 w-4" />}
          Search domains
        </Button>
      </form>
      {error && <p role="alert" className="mt-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm leading-6 text-amber-900">{error}</p>}
      {results.length > 0 && (
        <div aria-live="polite" className="mt-4 overflow-hidden rounded-2xl border border-white/25 bg-white text-[#281A32] shadow-xl">
          <div className="border-b border-[#E9E3ED] px-5 py-4">
            <p className="font-semibold">Domain search results</p>
            <p className="mt-1 text-sm text-[#6B6071]">We check registry availability and supplier pricing separately. An extension is purchasable when its registration price is verified; renewal and transfer pricing are configured separately.</p>
          </div>
          <div className="divide-y divide-[#E9E3ED]">
            {results.map((item, index) => (
              <div key={item.domain}>
              {(index === 0 || (index === 1 && results[0]?.isExactMatch)) && <p className="bg-[#F8F5FA] px-5 py-2 text-xs font-semibold uppercase tracking-wide text-[#6B5575]">{index === 0 && item.isExactMatch ? 'Your requested domain' : 'Alternative domains'}</p>}
              
              <div className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <p className="break-all font-semibold">{item.domain}</p>
                  <p className="mt-1 flex items-center gap-1.5 text-sm text-[#6B6071]">
                    {item.status === 'available' ? <><CheckCircle2 className="h-4 w-4 text-emerald-600" />Available · registry confirmed</> :
                     item.status === 'registered' ? <><XCircle className="h-4 w-4 text-amber-700" />Taken</> :
                     item.status === 'pricing_unavailable' ? <>Supplier quote returned · checkout not configured</> :
                     item.status === 'indeterminate' ? <>Registry availability could not be confirmed right now</> : null}
                  </p>
                  {item.message && <p className="mt-1 text-xs text-[#6B6071]">{item.message}</p>}
                  {item.priceMessage && <p className="mt-1 max-w-sm text-xs text-[#6B6071]">{item.priceMessage}</p>}
                </div>
                <div className="flex shrink-0 items-center justify-between gap-4 sm:justify-end">
                  <p className="font-semibold tabular-nums">{item.price === null ? '—' : `₦${item.price.toLocaleString('en-NG')}`}<span className="block text-right text-xs font-normal text-[#6B6071]">{item.priceEstimated ? 'estimated / first year' : '/ first year'}</span></p>
                  {item.available === true && item.checkoutAvailable === true && item.productId ? <Button asChild size="sm" className="bg-[#542477] text-white hover:bg-[#43205F]"><Link href={`/domains/checkout?domain=${encodeURIComponent(item.domain)}&plan=${encodeURIComponent(item.productId)}`}>Continue <ArrowRight className="ml-2 h-4 w-4" /></Link></Button> : null}
                </div>
              </div>
              </div>
            ))}
          </div>
        </div>
      )}
      {results.length > 0 && !domain.includes('.') && <p className="mt-3 text-xs leading-5 text-white/70">Showing up to 12 popular extensions first. You can continue with any option marked available when its registration price is verified. Search a full domain name to check a specific extension.</p>}
      <p className="mt-3 text-xs leading-5 text-white/70">Availability can change until registration is completed. Searching does not reserve a domain.</p>
    </div>
  );
}

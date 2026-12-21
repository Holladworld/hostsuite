'use client';

import { FormEvent, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowRight, CheckCircle2, Loader2, Search, XCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { customerMessages } from '@/lib/customer-messages';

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
  const [loadingMore, setLoadingMore] = useState(false);
  const searchRequestId = useRef(0);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const requestId = ++searchRequestId.current;
    const searchedDomain = domain;
    setChecking(true);
    setLoadingMore(false);
    setResults([]);
    setError('');
    try {
      const response = await fetch(`/api/domains/search?domain=${encodeURIComponent(searchedDomain)}&offset=0&limit=4`, { cache: 'no-store' });
      const data = await response.json() as { results?: SearchOption[]; error?: string; nextOffset?: number | null; totalResults?: number };
      if (!response.ok) throw new Error(customerMessages.domainSearchFailed);
      if (requestId !== searchRequestId.current) return;
      setResults(data.results ?? []);
      setChecking(false);
      if (!data.results?.length) setError('We could not find any available options right now. Try a full domain name or search again later.');

      // Render the first four options immediately. Fetch the remaining options
      // in the background so slow registries do not hold the initial response.
      if (typeof data.nextOffset === 'number' && data.nextOffset < (data.totalResults ?? 0)) {
        setLoadingMore(true);
        try {
          const moreResponse = await fetch(`/api/domains/search?domain=${encodeURIComponent(searchedDomain)}&offset=${data.nextOffset}&limit=4`, { cache: 'no-store' });
          const moreData = await moreResponse.json() as { results?: SearchOption[] };
          if (moreResponse.ok && requestId === searchRequestId.current) {
            setResults((current) => [...current, ...(moreData.results ?? []).filter((item) => !current.some((existing) => existing.domain === item.domain))]);
          }
        } catch (err) {
          console.warn('[HostSuite] Additional domain suggestions could not be loaded:', err);
        } finally {
          if (requestId === searchRequestId.current) setLoadingMore(false);
        }
      }
    } catch (err) {
      if (requestId !== searchRequestId.current) return;
      console.error('[HostSuite] Domain search failed:', err);
      setError(customerMessages.domainSearchFailed);
    } finally {
      if (requestId === searchRequestId.current) setChecking(false);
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
          <div className="divide-y divide-[#E9E3ED]">
            {results.map((item, index) => (
              <div key={item.domain}>
              {(index === 0 || (index === 1 && results[0]?.isExactMatch)) && <p className="bg-[#F8F5FA] px-5 py-2 text-xs font-semibold uppercase tracking-wide text-[#6B5575]">{index === 0 && item.isExactMatch ? 'Your requested domain' : 'Alternative domains'}</p>}
              
              <div className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <p className="break-all font-semibold">{item.domain}</p>
                  <p className="mt-1 flex items-center gap-1.5 text-sm text-[#6B6071]">
                    {item.status === 'available' ? <><CheckCircle2 className="h-4 w-4 text-emerald-600" />Available</> :
                     item.status === 'registered' ? <><XCircle className="h-4 w-4 text-amber-700" />Taken</> :
                     item.status === 'pricing_unavailable' ? <>Not available for registration yet</> :
                     item.status === 'indeterminate' ? <>Could not verify</> : null}
                  </p>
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
      {loadingMore && <p role="status" className="mt-3 text-xs text-white/70">Checking more domain options…</p>}
      {results.length > 0 && !domain.includes('.') && <p className="mt-3 text-xs leading-5 text-white/70">Showing popular extensions first. You can continue with any option marked available when its registration price is verified.</p>}
      <p className="mt-3 text-xs leading-5 text-white/70">Availability can change until registration is completed. Searching does not reserve a domain.</p>
    </div>
  );
}

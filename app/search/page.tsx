'use client';

import { useState } from 'react';
import type { FormEvent } from 'react';
import Link from 'next/link';
import { Search, Loader2, ArrowUpRight, BookOpen } from 'lucide-react';
import { SiteShell } from '@/components/site-shell';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';

type SearchResult = {
  id: string;
  title: string;
  excerpt: string;
  category: string;
  source: 'Help Centre' | 'HostSuite article' | 'Vobels article' | 'HostSuite service';
  href: string;
};

export default function SearchPage() {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<SearchResult[]>([]);
  const [loading, setLoading] = useState(false);
  const [searched, setSearched] = useState(false);
  const [error, setError] = useState('');

  async function handleSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const term = query.trim();
    if (term.length < 2) {
      setError('Enter at least two characters to search.');
      setResults([]);
      setSearched(false);
      return;
    }
    setLoading(true);
    setError('');
    try {
      const response = await fetch(`/api/search?q=${encodeURIComponent(term)}`, { cache: 'no-store' });
      const payload = await response.json() as { results?: SearchResult[]; error?: string };
      if (!response.ok) throw new Error(payload.error || 'Search is temporarily unavailable.');
      setResults(payload.results ?? []);
      setSearched(true);
    } catch (searchError) {
      setError(searchError instanceof Error ? searchError.message : 'Search is temporarily unavailable.');
      setResults([]);
    } finally {
      setLoading(false);
    }
  }

  return (
    <SiteShell>
      <main className="min-h-[65vh] px-4 py-12 sm:px-6 lg:px-8">
        <div className="mx-auto max-w-4xl">
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-primary">Search HostSuite and Vobels</p>
          <h1 className="mt-3 font-display text-3xl font-bold tracking-tight sm:text-4xl">Find an answer or service.</h1>
          <p className="mt-3 max-w-2xl text-sm leading-6 text-muted-foreground">Search Help Centre guides, HostSuite articles and services, and public articles from the Vobels Journal.</p>
          <form onSubmit={handleSearch} className="mt-7 flex flex-col gap-3 sm:flex-row">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-muted-foreground" />
              <Input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Try domain renewal, email setup or website recovery" className="h-12 pl-12" aria-label="Search content" />
            </div>
            <Button type="submit" className="h-12 min-w-32" disabled={loading}>{loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="mr-2 h-4 w-4" />}Search</Button>
          </form>
          {error && <p role="alert" className="mt-4 text-sm text-destructive">{error}</p>}
          {loading && <div className="mt-10 flex items-center justify-center gap-3 py-12 text-sm text-muted-foreground"><Loader2 className="h-5 w-5 animate-spin" />Searching public content…</div>}
          {!loading && searched && results.length === 0 && <div className="mt-10 rounded-2xl border border-dashed p-10 text-center"><BookOpen className="mx-auto h-9 w-9 text-muted-foreground/50" /><h2 className="mt-3 font-semibold">No matching results</h2><p className="mt-2 text-sm text-muted-foreground">Try a broader phrase or a different keyword.</p></div>}
          {!loading && results.length > 0 && <section className="mt-9" aria-label="Search results"><p className="mb-4 text-sm text-muted-foreground">{results.length} results for <strong className="text-foreground">“{query.trim()}”</strong></p><div className="divide-y rounded-2xl border">{results.map((result) => <article key={result.id} className="p-5"><div className="flex flex-wrap items-center gap-2"><Badge variant="secondary">{result.source}</Badge><span className="text-xs text-muted-foreground">{result.category}</span></div><h2 className="mt-2 text-base font-semibold"><Link href={result.href} className="hover:text-primary">{result.title}</Link></h2>{result.excerpt && <p className="mt-1 text-sm leading-6 text-muted-foreground">{result.excerpt}</p>}<Link href={result.href} className="mt-3 inline-flex items-center gap-1 text-sm font-semibold text-primary">Open result <ArrowUpRight className="h-4 w-4" /></Link></article>)}</div></section>}
        </div>
      </main>
    </SiteShell>
  );
}

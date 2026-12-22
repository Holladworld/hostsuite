import { NextResponse } from 'next/server';
import { createAdminSupabaseClient } from '@/lib/supabase-admin';
import { SERVICE_DETAILS } from '@/lib/constants';

export const dynamic = 'force-dynamic';

type PublicSearchResult = {
  id: string;
  title: string;
  excerpt: string;
  category: string;
  source: 'Help Centre' | 'HostSuite article' | 'Vobels article' | 'HostSuite service';
  href: string;
};

function safeTerm(value: string) {
  return value.replace(/[^a-zA-Z0-9\s.-]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
}

export async function GET(request: Request) {
  const term = safeTerm(new URL(request.url).searchParams.get('q') ?? '');
  if (term.length < 2) return NextResponse.json({ results: [] }, { headers: { 'Cache-Control': 'no-store' } });

  try {
    const admin = createAdminSupabaseClient();
    const pattern = `%${term}%`;
    const [helpResult, hostSuiteArticles, individualServices, vobelsResponse] = await Promise.all([
      admin.from('knowledge_base')
        .select('id,title,slug,excerpt,category,content')
        .eq('published', true)
        .or(`title.ilike.${pattern},excerpt.ilike.${pattern},content.ilike.${pattern}`)
        .limit(8),
      admin.from('blogs')
        .select('id,title,slug,excerpt,tags,content')
        .eq('published', true)
        .or(`title.ilike.${pattern},excerpt.ilike.${pattern},content.ilike.${pattern}`)
        .limit(8),
      admin.from('billing_products')
        .select('id,name,description,metadata')
        .eq('active', true)
        .eq('metadata->>catalogue_group', 'individual')
        .eq('metadata->>fulfilment', 'manual')
        .or(`name.ilike.${pattern},description.ilike.${pattern}`)
        .limit(8),
      // Vobels exposes a public, published-only post index. Only metadata is
      // forwarded to the browser; article bodies and draft records are not.
      fetch('https://vobels.com.ng/api/v1/posts', { cache: 'no-store', signal: AbortSignal.timeout(5_000) })
        .then(async (response) => response.ok ? await response.json() as { posts?: Array<{ id?: string; title?: string; slug?: string; snippet?: string; content?: string; category?: string; tags?: string[]; draft?: boolean }> } : { posts: [] })
        .catch(() => ({ posts: [] })),
    ]);

    if (helpResult.error) throw helpResult.error;
    if (hostSuiteArticles.error) throw hostSuiteArticles.error;
    if (individualServices.error) throw individualServices.error;

    const results: PublicSearchResult[] = [
      ...(helpResult.data ?? []).map((item) => ({
        id: `help-${item.id}`,
        title: item.title,
        excerpt: item.excerpt ?? '',
        category: item.category,
        source: 'Help Centre' as const,
        href: `/knowledge/${encodeURIComponent(item.slug)}`,
      })),
      ...(hostSuiteArticles.data ?? []).map((item) => ({
        id: `hostsuite-article-${item.id}`,
        title: item.title,
        excerpt: item.excerpt ?? '',
        category: 'HostSuite article',
        source: 'HostSuite article' as const,
        href: `/blog/${encodeURIComponent(item.slug)}`,
      })),
      ...(individualServices.data ?? []).map((item) => ({
        id: `service-${item.id}`,
        title: item.name,
        excerpt: item.description ?? '',
        category: 'Individual service',
        source: 'HostSuite service' as const,
        href: '/individual-services',
      })),
      ...(vobelsResponse.posts ?? [])
        .filter((post) => !post.draft && typeof post.title === 'string' && typeof post.slug === 'string')
        .filter((post) => `${post.title} ${post.snippet ?? ''} ${post.content ?? ''} ${post.category ?? ''} ${(post.tags ?? []).join(' ')}`.toLowerCase().includes(term.toLowerCase()))
        .slice(0, 8)
        .map((post) => ({
          id: `vobels-${post.id ?? post.slug}`,
          title: post.title as string,
          excerpt: post.snippet ?? '',
          category: post.category ?? 'Vobels Journal',
          source: 'Vobels article' as const,
          href: `https://vobels.com.ng/blog/${encodeURIComponent(post.slug as string)}`,
        })),
      ...SERVICE_DETAILS
        .filter((service) => `${service.title} ${service.summary} ${service.deliverables.join(' ')}`.toLowerCase().includes(term.toLowerCase()))
        .map((service) => ({
          id: `service-detail-${service.slug}`,
          title: service.title,
          excerpt: service.summary,
          category: 'Service',
          source: 'HostSuite service' as const,
          href: `/services#${service.slug}`,
        })),
    ];

    return NextResponse.json({ results: results.slice(0, 30) }, {
      headers: { 'Cache-Control': 'no-store' },
    });
  } catch (error) {
    console.error('Public search failed', error);
    return NextResponse.json({ error: 'Search is temporarily unavailable.' }, { status: 503 });
  }
}

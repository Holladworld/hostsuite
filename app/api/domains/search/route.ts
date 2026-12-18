import { NextResponse } from 'next/server';
import { lookupDomainAvailability } from '@/lib/domains/rdap';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const domain = new URL(request.url).searchParams.get('domain')?.trim().toLowerCase();
  if (!domain || domain.length > 253 || !/^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\\.)+[a-z]{2,63}$/.test(domain)) {
    return NextResponse.json({ error: 'Enter a valid domain name.' }, { status: 400 });
  }

  const result = await lookupDomainAvailability(domain);
  if (result.status === 'indeterminate') {
    return NextResponse.json({
      error: result.message,
      code: 'LOOKUP_INDETERMINATE',
      domain,
      source: result.source,
    }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }

  return NextResponse.json({
    domain,
    available: result.status === 'available',
    status: result.status,
    source: result.source,
  }, { headers: { 'Cache-Control': 'no-store' } });
}

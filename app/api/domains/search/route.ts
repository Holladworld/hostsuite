import { NextResponse } from 'next/server';
import { checkDomainAvailability } from '@/lib/domains/rdap';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const domain = new URL(request.url).searchParams.get('domain')?.trim().toLowerCase();
  if (!domain || domain.length > 253 || !domain.includes('.')) {
    return NextResponse.json({ error: 'Enter a valid domain name.' }, { status: 400 });
  }

  const result = await checkDomainAvailability(domain);
  if (result.status === 'inconclusive') {
    return NextResponse.json({ domain, available: null, status: result.status, source: result.source, error: result.message }, { status: 502 });
  }
  return NextResponse.json({
    domain,
    available: result.available,
    status: result.status,
    source: result.source,
    message: result.message,
  });
}

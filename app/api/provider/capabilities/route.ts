import { NextResponse } from 'next/server';
import { getHostingProviderStatus, getProviderStatus } from '@/lib/providers/registry';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const selected = getHostingProviderStatus();
    const truehost = getProviderStatus('truehost');
    const domainSupplier = getProviderStatus('whogohost');
    const effective = selected.configured ? selected : truehost.configured ? truehost : selected;
    const readyStatuses = [selected, truehost].filter((status) => status.configured);
    const capabilities = Array.from(new Set(readyStatuses.flatMap((status) => status.supportedCapabilities)));
    const satisfied = Array.from(new Set(readyStatuses.flatMap((status) => status.configurationSatisfiedCapabilities)));
    return NextResponse.json({
      provider: effective.provider,
      capabilities,
      configuration: {
        mode: effective.mode,
        configured: readyStatuses.length > 0,
        configurationSatisfiedCapabilities: satisfied,
      },
      domainSupplier: {
        provider: domainSupplier.provider,
        mode: domainSupplier.mode,
        configured: domainSupplier.configured,
        supportedCapabilities: domainSupplier.supportedCapabilities,
        configurationSatisfiedCapabilities: domainSupplier.configurationSatisfiedCapabilities,
      },
    });
  } catch (error) {
    console.error('Provider capability check failed:', error);
    return NextResponse.json({ error: 'Provider is not configured.' }, { status: 503 });
  }
}

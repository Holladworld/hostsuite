import { DomainCheckoutGate } from '@/components/domain-checkout-gate';

type SearchParams = Promise<{ plan?: string; domain?: string; management?: string }>;

export default async function DomainCheckoutPage({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  return <DomainCheckoutGate domain={params.domain ?? ''} managementMode={params.management === 'hostsuite' || params.management === 'help' ? params.management : 'self'} />;
}

import { ServicePurchaseFlow } from '@/components/service-purchase-flow';

type SearchParams = Promise<{ plan?: string; domain?: string; management?: string }>;

export default async function DomainCheckoutPage({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  return <ServicePurchaseFlow service="domain" managementMode={params.management === 'hostsuite' || params.management === 'help' ? params.management : 'self'} initialPlanId={params.plan} initialDomain={params.domain} />;
}

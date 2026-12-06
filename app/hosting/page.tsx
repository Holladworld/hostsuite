import type { Metadata } from 'next';
import { PublicHostingStorefront } from '@/components/public-hosting-storefront';

export const metadata: Metadata = {
  title: 'Website Hosting | HostSuite',
  description: 'Compare website hosting plans and order hosting through your HostSuite account.',
};

export default function HostingPage() {
  return <PublicHostingStorefront />;
}

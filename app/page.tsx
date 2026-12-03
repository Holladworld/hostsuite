import { Suspense } from 'react';
import Link from 'next/link';
import { Globe2, Server, Mail, LifeBuoy } from 'lucide-react';
import { SiteShell } from '@/components/site-shell';
import { Services } from '@/components/services';
import { DiagnosticTool } from '@/components/diagnostic-tool';
import { Pricing } from '@/components/pricing';

const PRODUCT_LINKS = [
  { label: 'Domains', description: 'Search and register a domain', href: '/domains', Icon: Globe2 },
  { label: 'Hosting', description: 'Explore available packages', href: '/hosting', Icon: Server },
  { label: 'Email', description: 'Business email setup and support', href: '/services#email-deliverability', Icon: Mail },
  { label: 'Website support', description: 'Get help with your website', href: '/#diagnostic', Icon: LifeBuoy },
];

function ProductNavigation() {
  return (
    <nav aria-label="Explore HostSuite services" className="border-b border-[#E8E8EB] bg-white">
      <div className="mx-auto grid max-w-[1440px] grid-cols-2 px-5 sm:px-8 md:grid-cols-4 lg:px-12">
        {PRODUCT_LINKS.map(({ label, description, href, Icon }, index) => (
          <Link
            key={label}
            href={href}
            className={`group flex min-h-[92px] items-center gap-3 border-[#E8E8EB] py-4 transition-colors hover:bg-[#F4F4F5] sm:min-h-[100px] sm:gap-4 sm:px-4 ${index % 2 === 1 ? 'border-l pl-4' : 'pr-3'} ${index > 1 ? 'border-t md:border-t-0' : ''} ${index === 2 ? 'md:border-l' : ''}`}
          >
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-[#F4F4F5] text-[#5D2A86] transition-colors group-hover:bg-[#5D2A86] group-hover:text-white">
              <Icon className="h-5 w-5" />
            </span>
            <span className="min-w-0">
              <span className="block text-sm font-bold text-[#17121D]">{label}</span>
              <span className="mt-1 block text-xs leading-5 text-[#66636B]">{description}</span>
            </span>
          </Link>
        ))}
      </div>
    </nav>
  );
}

export default function Home() {
  return (
    <SiteShell>
      <div className="hostsuite-home">
        <Suspense fallback={null}>
          <DiagnosticTool />
        </Suspense>
        <ProductNavigation />
        <Services />
        <Pricing />
      </div>
    </SiteShell>
  );
}

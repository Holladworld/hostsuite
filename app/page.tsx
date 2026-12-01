import { Suspense } from 'react';
import { SiteShell } from '@/components/site-shell';
import { Services } from '@/components/services';
import { DiagnosticTool } from '@/components/diagnostic-tool';
import { Pricing } from '@/components/pricing';

export default function Home() {
  return (
    <SiteShell>
      <div className="hostsuite-home">
        <Suspense fallback={null}>
          <DiagnosticTool />
        </Suspense>
        <Services />
        <Pricing />
      </div>
    </SiteShell>
  );
}

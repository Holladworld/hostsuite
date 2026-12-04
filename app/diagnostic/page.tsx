import { Suspense } from 'react';
import Link from 'next/link';
import { DiagnosticTool } from '@/components/diagnostic-tool';

export const metadata = {
  title: 'Complete your website support request | HostSuite',
  description: 'Tell HostSuite a little more about your website and how we can help.',
};

export default function DiagnosticPage() {
  return (
    <main className="min-h-screen bg-[#F4F4F5]">
      <header className="border-b border-[#E5E7EB] bg-white">
        <div className="mx-auto flex h-[72px] max-w-[1100px] items-center justify-between px-5 sm:px-8">
          <Link href="/" className="flex items-center gap-2.5" aria-label="HostSuite home">
            <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#5D2A86] text-lg font-extrabold tracking-[-0.08em] text-white">H</span>
            <span className="text-[1.55rem] font-bold tracking-[-0.065em] text-[#111111]">Host<span className="text-[#5D2A86]">Suite</span></span>
          </Link>
          <Link href="/#diagnostic" className="text-sm font-semibold text-[#5D2A86] transition-colors hover:text-[#482069]">
            Back to homepage
          </Link>
        </div>
      </header>
      <div className="mx-auto max-w-[1100px] px-0">
        <div className="px-5 pt-8 sm:px-8 sm:pt-12">
          <p className="text-xs font-bold uppercase tracking-[0.16em] text-[#5D2A86]">Website support request</p>
          <h1 className="mt-3 text-3xl font-bold tracking-[-0.05em] text-[#17121D] sm:text-4xl">Let’s understand what you need.</h1>
          <p className="mt-3 max-w-2xl text-sm leading-6 text-[#52525B]">A few more details will help us understand your setup and recommend the right next step.</p>
        </div>
        <Suspense fallback={<div className="px-5 py-12 text-sm text-[#52525B] sm:px-8">Loading your diagnostic…</div>}>
          <DiagnosticTool standalone />
        </Suspense>
      </div>
    </main>
  );
}

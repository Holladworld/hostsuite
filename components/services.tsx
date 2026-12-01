'use client';

import Link from 'next/link';
import { motion, useReducedMotion } from 'framer-motion';
import { ArrowUpRight } from 'lucide-react';

const situations = [
  { n: '01', label: 'RECOVERY', title: 'Get back into your website.', copy: 'Regain access, understand what you own and get your site back into capable hands.', action: 'Recover website access', href: '/?issue=developer-ghosted#diagnostic' },
  { n: '02', label: 'BUSINESS EMAIL', title: 'Make sure your emails arrive.', copy: 'Resolve bounced messages, spam placement and mailbox problems.', action: 'Fix business email', href: '/services#email-deliverability' },
  { n: '03', label: 'WEBSITE CARE', title: 'Keep your website in good shape.', copy: 'Updates, backups, security and content changes handled by a steady team.', action: 'Explore website care', href: '/services#managed-servers' },
  { n: '04', label: 'AI-BUILT WEBSITES', title: 'Keep building. We’ll handle the technical side.', copy: 'Get support for the website you made with AI—without being pushed into a rebuild.', action: 'Get support for my site', href: '/portal/website-builder' },
];

const steps = [
  { n: '01', title: 'Tell us what’s happening', copy: 'Share the issue and a little context.' },
  { n: '02', title: 'Agree the next step', copy: 'We review it, explain the options and confirm the scope.' },
  { n: '03', title: 'We take it from there', copy: 'We do the agreed work and keep you updated.' },
];

export function Services() {
  const reduceMotion = useReducedMotion();

  return (
    <>
      <section id="services" className="scroll-mt-20 bg-white py-16 sm:py-20 lg:py-24">
        <div className="mx-auto max-w-[1440px] px-5 sm:px-8 lg:px-12">
          <div className="mb-9 flex flex-col gap-3 sm:mb-11 lg:flex-row lg:items-end lg:justify-between">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-[0.15em] text-[#75469B]">What we look after</p>
              <h2 className="mt-3 max-w-[680px] font-display text-[clamp(2.5rem,4.8vw,4.6rem)] font-semibold leading-[1.02] tracking-[-0.055em] text-[#281936]">Practical help for the website you already have.</h2>
            </div>
            <p className="max-w-[360px] text-sm leading-6 text-[#6B6173]">From one urgent fix to ongoing care, start with what your business needs.</p>
          </div>

          <div className="grid gap-3 md:grid-cols-2">
            {situations.map((item, index) => (
              <motion.article key={item.n} initial={false} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true, amount: 0.18 }} transition={{ duration: 0.4, delay: reduceMotion ? 0 : index * 0.04 }} className="group flex min-h-[220px] flex-col justify-between rounded-2xl border border-[#E8E3EB] bg-white p-5 transition-colors hover:border-[#B99AD0] sm:min-h-[235px] sm:p-7">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-extrabold tracking-[0.15em] text-[#75469B]">{item.label}</span>
                  <span className="font-display text-2xl font-semibold tracking-[-0.05em] text-[#B8AABD]">{item.n}</span>
                </div>
                <div className="mt-7">
                  <h3 className="font-display text-2xl font-semibold leading-tight tracking-[-0.04em] text-[#281936] sm:text-[1.8rem]">{item.title}</h3>
                  <p className="mt-2 max-w-[470px] text-sm leading-6 text-[#6B6173]">{item.copy}</p>
                  <Link href={item.href} className="mt-4 inline-flex items-center gap-2 text-xs font-extrabold text-[#5D2A86]">{item.action}<ArrowUpRight className="h-4 w-4 transition-transform group-hover:translate-x-1 group-hover:-translate-y-1" /></Link>
                </div>
              </motion.article>
            ))}
          </div>

          <div className="mt-6 flex flex-col gap-3 border-t border-[#E8E3EB] pt-5 sm:flex-row sm:items-center sm:justify-between">
            <p className="max-w-2xl text-sm leading-6 text-[#6B6173]">If your current hosting works, you can keep it. We’ll only recommend a move when there’s a good reason.</p>
            <Link href="/services#zero-downtime-migration" className="inline-flex shrink-0 items-center gap-2 text-xs font-extrabold text-[#5D2A86]">Explore all services <ArrowUpRight className="h-4 w-4" /></Link>
          </div>
        </div>
      </section>

      <section id="how-it-works" className="scroll-mt-20 bg-[#F7F4F9] py-14 sm:py-16">
        <div className="mx-auto max-w-[1440px] px-5 sm:px-8 lg:px-12">
          <div className="flex flex-col gap-3 border-b border-[#E5DCEC] pb-7 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-[0.15em] text-[#75469B]">How it works</p>
              <h2 className="mt-3 font-display text-[clamp(2.2rem,4vw,3.5rem)] font-semibold leading-[1.02] tracking-[-0.05em] text-[#281936]">Clear steps. No technical maze.</h2>
            </div>
            <p className="max-w-[340px] text-sm leading-6 text-[#6B6173]">You stay in control. We explain the work before anything moves ahead.</p>
          </div>
          <div className="grid gap-6 pt-7 sm:grid-cols-3 sm:gap-8">
            {steps.map((step) => (
              <div key={step.n} className="flex gap-4">
                <span className="font-display text-3xl font-semibold tracking-[-0.05em] text-[#8B65A5]">{step.n}</span>
                <div>
                  <h3 className="font-display text-lg font-semibold tracking-[-0.03em] text-[#281936]">{step.title}</h3>
                  <p className="mt-1 text-sm leading-6 text-[#6B6173]">{step.copy}</p>
                </div>
              </div>
            ))}
          </div>
          <div className="mt-8 flex flex-wrap items-center justify-between gap-3 border-t border-[#E5DCEC] pt-6">
            <p className="text-sm text-[#6B6173]">Need ongoing support? See the available care plans.</p>
            <Link href="/#pricing" className="inline-flex items-center gap-2 rounded-lg bg-[#5D2A86] px-5 py-3 text-xs font-bold text-white transition-colors hover:bg-[#482069]">View pricing <ArrowUpRight className="h-4 w-4" /></Link>
          </div>
        </div>
      </section>
    </>
  );
}

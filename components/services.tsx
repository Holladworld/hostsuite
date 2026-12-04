'use client';

import Link from 'next/link';
import { motion, useReducedMotion } from 'framer-motion';
import { Button } from '@/components/ui/button';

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
      <section id="services" className="scroll-mt-20 bg-[#FFFFFF] py-16 sm:py-20 lg:py-24">
        <div className="mx-auto max-w-[1440px] px-5 sm:px-8 lg:px-12">
          <div className="mb-9 flex flex-col gap-3 sm:mb-11 lg:flex-row lg:items-end lg:justify-between">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-[0.15em] text-[#5D2A86]">What we look after</p>
              <h2 className="mt-3 max-w-[680px] font-display text-[clamp(2.5rem,4.8vw,4.6rem)] font-semibold leading-[1.02] tracking-[-0.055em] text-[#17121D]">Practical help for the website you already have.</h2>
            </div>
            <p className="max-w-[360px] text-sm leading-6 text-[#52525B]">From one urgent fix to ongoing care, start with what your business needs.</p>
          </div>

          <div className="grid gap-5 md:grid-cols-2">
            {situations.map((item, index) => (
              <motion.article key={item.n} initial={false} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true, amount: 0.18 }} transition={{ duration: 0.4, delay: reduceMotion ? 0 : index * 0.04 }} className="group overflow-hidden rounded-[1.35rem] border border-[#E5E7EB] bg-white shadow-[0_8px_32px_rgba(30,24,18,0.045)] transition-all duration-300 hover:-translate-y-1 hover:shadow-[0_18px_44px_rgba(30,24,18,0.10)]">
                <div className="relative h-44 overflow-hidden bg-[#F4F4F5] sm:h-56">
                  <img
                    src={[
                      'https://images.unsplash.com/photo-1498050108023-c5249f4df085?auto=format&fit=crop&w=1000&q=85',
                      'https://images.unsplash.com/photo-1557200134-90327ee9fafa?auto=format&fit=crop&w=1000&q=85',
                      'https://images.unsplash.com/photo-1521737711867-e3b97375f902?auto=format&fit=crop&w=1000&q=85',
                      'https://images.unsplash.com/photo-1519389950473-47ba0277781c?auto=format&fit=crop&w=1000&q=85',
                    ][index]}
                    alt={[
                      'Website development workspace',
                      'Business email on a laptop',
                      'A team collaborating on digital work',
                      'A team working with technology',
                    ][index]}
                    className="h-full w-full object-cover transition-transform duration-500 hover:scale-[1.03]"
                    loading="lazy"
                  />
                  <span className="absolute left-4 top-4 rounded-md bg-white/95 px-3 py-1.5 text-[10px] font-extrabold tracking-[0.13em] text-[#5D2A86]">{item.label}</span>
                </div>
                <div className="flex min-h-[245px] flex-col justify-between p-5 sm:min-h-[260px] sm:p-7">
                  <div className="flex items-center justify-end">
                    <span className="font-display text-2xl font-semibold tracking-[-0.05em] text-[#5D2A86]">{item.n}</span>
                  </div>
                  <div className="mt-4">
                  <h3 className="font-display text-2xl font-semibold leading-tight tracking-[-0.04em] text-[#17121D] sm:text-[1.8rem]">{item.title}</h3>
                  <p className="mt-2 max-w-[470px] text-sm leading-6 text-[#52525B]">{item.copy}</p>
                  <Button asChild className="mt-5 h-11 w-full rounded-md bg-[#5D2A86] px-7 py-3 text-sm font-bold text-white hover:bg-[#482069] sm:w-auto"><Link href={item.href}>{item.action}</Link></Button>
                  </div>
                </div>
              </motion.article>
            ))}
          </div>

          <div className="mt-6 flex flex-col gap-3 border-t border-[#E5E7EB] pt-5 sm:flex-row sm:items-center sm:justify-between">
            <p className="max-w-2xl text-sm leading-6 text-[#52525B]">If your current hosting works, you can keep it. We’ll only recommend a move when there’s a good reason.</p>
            <Button asChild variant="outline" className="h-11 shrink-0 rounded-md border-[#5D2A86] px-7 py-3 text-sm font-bold text-[#5D2A86] hover:bg-[#F4F4F5]"><Link href="/services#zero-downtime-migration">Explore all services</Link></Button>
          </div>
        </div>
      </section>

      <section id="how-it-works" className="scroll-mt-20 bg-[#F7F7F8] py-16 sm:py-20">
        <div className="mx-auto max-w-[1440px] px-5 sm:px-8 lg:px-12">
          <div className="flex flex-col gap-3 border-b border-[#E5E7EB] pb-7 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-[0.15em] text-[#5D2A86]">How it works</p>
              <h2 className="mt-3 font-display text-[clamp(2.2rem,4vw,3.5rem)] font-semibold leading-[1.02] tracking-[-0.05em] text-[#17121D]">Clear steps. No technical maze.</h2>
            </div>
            <p className="max-w-[340px] text-sm leading-6 text-[#52525B]">You stay in control. We explain the work before anything moves ahead.</p>
          </div>
          <div className="grid gap-6 pt-7 sm:grid-cols-3 sm:gap-8">
            {steps.map((step) => (
              <div key={step.n} className="flex gap-4">
                <span className="font-display text-3xl font-semibold tracking-[-0.05em] text-[#5D2A86]">{step.n}</span>
                <div>
                  <h3 className="font-display text-lg font-semibold tracking-[-0.03em] text-[#17121D]">{step.title}</h3>
                  <p className="mt-1 text-sm leading-6 text-[#52525B]">{step.copy}</p>
                </div>
              </div>
            ))}
          </div>
          <div className="mt-8 flex flex-wrap items-center justify-between gap-3 border-t border-[#E5E7EB] pt-6">
            <p className="text-sm text-[#52525B]">Need ongoing support? See the available care plans.</p>
            <Button asChild className="h-11 rounded-lg bg-[#5D2A86] px-5 text-sm font-bold text-white hover:bg-[#482069]"><Link href="/#pricing">View pricing</Link></Button>
          </div>
        </div>
      </section>
    </>
  );
}

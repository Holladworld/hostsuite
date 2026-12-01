'use client';

import Link from 'next/link';
import { motion } from 'framer-motion';
import { ArrowUpRight, Check, Mail, ShieldCheck, Wrench } from 'lucide-react';
import { useSiteSettings } from '@/hooks/use-content';
import { waLink } from '@/lib/constants';

export function Hero() {
  const { settings } = useSiteSettings();
  const cmsHeadline = settings.hero?.headline?.trim();
  const cmsSubheadline = settings.hero?.subheadline?.trim();
  const headline = !cmsHeadline || cmsHeadline === 'Build it. Launch it. Keep it running.'
    ? <>Your website,<br /><span className="text-[#5D2A86]">taken care of.</span></>
    : cmsHeadline;
  const subheadline = !cmsSubheadline || cmsSubheadline.startsWith('Your website, domain, hosting')
    ? 'From website fixes and lost access to business email and ongoing care, get practical help from one team.'
    : cmsSubheadline;

  return (
    <section className="relative overflow-hidden bg-white text-[#111111]">
      <div className="relative mx-auto grid max-w-[1440px] items-center gap-10 px-5 py-14 sm:px-8 sm:py-20 lg:min-h-[540px] lg:grid-cols-[1.05fr_0.95fr] lg:gap-12 lg:px-12 lg:py-16">
        <div className="relative z-10">
          <p className="inline-flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.16em] text-[#5D2A86]">
            <span className="h-2 w-2 rounded-full bg-[#5D2A86]" /> Website support for businesses
          </p>
          <motion.h1
            initial={false}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.55, ease: [0.22, 1, 0.36, 1] }}
            className="mt-6 max-w-[690px] font-body text-[clamp(3.2rem,6.4vw,6rem)] font-semibold leading-[0.98] tracking-[-0.065em] text-[#111111] [text-wrap:balance]"
          >
            {headline}
          </motion.h1>
          <motion.p
            initial={false}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.5, delay: 0.1 }}
            className="mt-6 max-w-[540px] text-base leading-8 text-[#5F5F65] sm:text-lg"
          >
            {subheadline}
          </motion.p>
          <div className="mt-8 flex flex-col gap-3 sm:flex-row">
            <Link href="/#diagnostic" className="inline-flex min-h-[52px] items-center justify-center gap-3 rounded-lg bg-[#5D2A86] px-6 py-4 text-sm font-bold text-white transition-colors hover:bg-[#482069]">
              Tell us what’s happening <ArrowUpRight className="h-4 w-4" />
            </Link>
            <a href={waLink('Hello HostSuite, I would like to speak with someone about looking after my existing website.')} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-[52px] items-center justify-center gap-2 rounded-lg border border-[#D8D8DC] bg-white px-6 py-4 text-sm font-bold text-[#222222] transition-colors hover:border-[#5D2A86] hover:text-[#5D2A86]">
              Talk to a real person
            </a>
          </div>
          <div className="mt-8 flex flex-wrap gap-x-6 gap-y-3 text-xs font-semibold text-[#5F5F65]">
            {['Keep the website you already have', 'No forced hosting move', 'One-off help or ongoing care'].map((item) => (
              <p key={item} className="flex items-center gap-2"><Check className="h-4 w-4 shrink-0 text-[#5D2A86]" />{item}</p>
            ))}
          </div>
        </div>

        <motion.div
          initial={false}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          transition={{ duration: 0.6, delay: 0.1 }}
          className="relative mx-auto w-full max-w-[590px] lg:ml-auto"
        >
          <div className="relative overflow-hidden rounded-2xl bg-[#111111] p-5 text-white sm:p-7">
            <div className="flex items-center justify-between border-b border-white/15 pb-5">
              <div className="flex items-center gap-3">
                <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#5D2A86] text-sm font-extrabold">H</span>
                <span className="text-sm font-bold">Website support, made simple.</span>
              </div>
              <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-white/55">HOSTSUITE</span>
            </div>
            <div className="py-7">
              <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-[#B99AD0]">Start wherever you are</p>
              <p className="mt-4 max-w-[420px] font-body text-4xl font-semibold leading-[1.02] tracking-[-0.055em] sm:text-5xl">A problem to fix.<br /><span className="text-[#B99AD0]">A site to look after.</span></p>
              <p className="mt-4 max-w-[360px] text-sm leading-6 text-white/65">Tell us what is happening. We’ll help you work out the next step.</p>
            </div>
            <div className="grid gap-2 border-t border-white/15 pt-5 sm:grid-cols-2">
              <div className="flex items-center gap-3 rounded-lg bg-white/[0.06] p-3">
                <Wrench className="h-5 w-5 shrink-0 text-[#B99AD0]" />
                <span className="text-xs font-semibold">Fix and recover</span>
              </div>
              <div className="flex items-center gap-3 rounded-lg bg-white/[0.06] p-3">
                <Mail className="h-5 w-5 shrink-0 text-[#B99AD0]" />
                <span className="text-xs font-semibold">Email and ongoing care</span>
              </div>
            </div>
            <div className="mt-5 flex items-center gap-2 text-[11px] font-semibold text-white/55">
              <ShieldCheck className="h-4 w-4 text-[#B99AD0]" /> Clear advice. Agreed work. Real support.
            </div>
          </div>
        </motion.div>
      </div>
    </section>
  );
}

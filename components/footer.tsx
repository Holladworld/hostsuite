import Link from 'next/link';
import { Server, Mail, MessageCircle, ShieldCheck, ArrowUpRight, Instagram as InstagramIcon } from 'lucide-react';
import { BRAND, FOOTER_LINKS, SOCIAL_LINKS, waLink } from '@/lib/constants';

export function Footer() {
  return (
    <footer className="relative mt-auto overflow-hidden bg-[#111015] text-white">\n      <div className="pointer-events-none absolute -right-24 top-0 h-96 w-96 rounded-full bg-[#5D2A86]/20 blur-[100px]" aria-hidden />
      <div className="relative mx-auto max-w-7xl px-4 pb-12 pt-14 sm:px-6 lg:px-8">\n        <div className="mb-14 grid gap-6 rounded-2xl border border-white/10 bg-white/[0.055] p-6 sm:grid-cols-[1fr_auto] sm:items-center sm:p-8">\n          <div><p className="text-[10px] font-bold uppercase tracking-[0.18em] text-[#B99AD0]">A better way to look after your website</p><h2 className="mt-2 max-w-xl text-2xl font-bold tracking-[-0.04em] text-white sm:text-3xl">Need a hand with your website?</h2><p className="mt-2 max-w-xl text-sm leading-6 text-white/65">Tell us what is happening. We will help you work out the right next step.</p></div>\n          <Link href="/#diagnostic" className="inline-flex min-h-12 items-center justify-center rounded-lg bg-[#5D2A86] px-6 text-sm font-bold text-white transition-colors hover:bg-[#482069]">Start a diagnostic</Link>\n        </div>
        <div className="grid gap-12 lg:grid-cols-4">
          <div className="lg:pr-8">
            <Link href="/" className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#5D2A86] text-white"><Server className="h-5 w-5" /></div>
              <span className="font-body text-lg font-bold tracking-tight">HostSuite</span>
            </Link>
            <div className="mt-2"><span className="inline-flex items-center rounded-full bg-white/10 px-2.5 py-1 text-[11px] font-medium text-white/75">by Vobels Limited</span></div>
            <p className="mt-4 max-w-xs text-sm leading-relaxed text-white/60">Website management, recovery and ongoing care for businesses.</p>
            <div className="mt-6 flex flex-wrap items-center gap-3">
              {SOCIAL_LINKS.map((social) => <a key={social.label} href={social.href} target="_blank" rel="noopener noreferrer" className="group flex items-center gap-2 rounded-lg border border-white/15 bg-white/[0.04] px-3 py-2 text-xs font-medium text-white/70 transition-all hover:border-[#5D2A86] hover:bg-[#5D2A86]/20 hover:text-white" aria-label={`${social.label}: ${social.handle}`}><SocialIcon label={social.label} /><span>{social.label}</span><ArrowUpRight className="h-3 w-3 opacity-50 transition-opacity group-hover:opacity-100" /></a>)}
            </div>
          </div>
          <div>
            <h4 className="font-body text-sm font-semibold uppercase tracking-wider text-white/90">Solutions &amp; Services</h4>
            <ul className="mt-4 space-y-2.5 text-sm">{FOOTER_LINKS.Solutions.map((link) => <li key={link.href}><Link href={link.href} scroll className="text-white/60 transition-colors hover:text-white">{link.label}</Link></li>)}</ul>
          </div>
          <div>
            <h4 className="font-body text-sm font-semibold uppercase tracking-wider text-white/90">Resources &amp; Company</h4>
            <ul className="mt-4 space-y-2.5 text-sm">{FOOTER_LINKS.Company.map((link) => <li key={link.href}><Link href={link.href} scroll className="text-white/60 transition-colors hover:text-white">{link.label}</Link></li>)}</ul>
          </div>
          <div>
            <h4 className="font-body text-sm font-semibold uppercase tracking-wider text-white/90">Emergency Ops Desk</h4>
            <div className="mt-4 space-y-4">
              <a href={waLink('Hello HostSuite, I need emergency infrastructure help.')} target="_blank" rel="noopener noreferrer" className="flex items-center gap-3 rounded-xl border border-[#5D2A86]/60 bg-[#5D2A86]/20 px-4 py-3 text-sm font-semibold text-white transition-all hover:bg-[#5D2A86]/35"><MessageCircle className="h-5 w-5 shrink-0 text-[#B99AD0]" /><div className="flex min-w-0 flex-col"><span>WhatsApp Emergency Desk</span><span className="text-xs font-normal text-white/50">{BRAND.whatsappDisplay}</span></div></a>
              <a href={`mailto:${BRAND.supportEmail}`} className="flex min-w-0 items-start gap-3 text-sm text-white/60 transition-colors hover:text-white"><Mail className="mt-0.5 h-4 w-4 shrink-0 text-white/40" /><span className="break-all">{BRAND.supportEmail}</span></a>
              <p className="text-xs leading-5 text-white/45">For website issues, account questions and ongoing support, contact our team using the details above.</p>
            </div>
          </div>
        </div>
        <div className="mt-14 flex flex-col items-center justify-between gap-4 border-t border-white/10 pt-8 sm:flex-row">
          <p className="text-center text-xs text-white/50 sm:text-left">&copy; 2026 Vobels Limited. All rights reserved.</p>
          <div className="flex flex-wrap items-center justify-center gap-x-6 gap-y-3">{FOOTER_LINKS.Legal.map((link) => <Link key={link.href} href={link.href} className="text-xs text-white/50 transition-colors hover:text-white/80">{link.label}</Link>)}<div className="flex items-center gap-1.5 text-xs text-white/50"><ShieldCheck className="h-3.5 w-3.5 text-[#B99AD0]" /><span>SSL Secured</span></div></div>
        </div>
      </div>
    </footer>
  );
}

function SocialIcon({ label }: { label: string }) {
  if (label === 'TikTok') return <svg className="h-4 w-4" viewBox="0 0 24 24" fill="currentColor" aria-hidden><path d="M19.59 6.69a4.83 4.83 0 0 1-3.77-4.25V2h-3.45v13.67a2.89 2.89 0 0 1-5.2 1.73 2.89 2.89 0 0 1 2.31-4.54c.3 0 .6.04.88.13V9.4a6.33 6.33 0 0 0-1-.05A6.34 6.34 0 0 0 5 20.1a6.34 6.34 0 0 0 10.86-4.43v-7a8.16 8.16 0 0 0 4.77 1.52v-3.4a4.85 4.85 0 0 1-1.04-.1z" /></svg>;
  if (label === 'Instagram') return <InstagramIcon className="h-4 w-4" />;
  return null;
}

'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { motion, AnimatePresence } from 'framer-motion';
import { Menu, X, MessageCircle, Search, ShoppingBag } from 'lucide-react';
import { BRAND, NAV_LINKS, waLink } from '@/lib/constants';

export function Header() {
  const [scrolled, setScrolled] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [cartCount, setCartCount] = useState(0);
  const pathname = usePathname();

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 12);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  useEffect(() => setMobileOpen(false), [pathname]);

  useEffect(() => {
    const updateCartCount = () => {
      try {
        const value = JSON.parse(sessionStorage.getItem('hostsuite:commerce-cart') || '[]');
        setCartCount(Array.isArray(value) ? value.length : 0);
      } catch { setCartCount(0); }
    };
    updateCartCount();
    window.addEventListener('hostsuite:cart-updated', updateCartCount);
    window.addEventListener('storage', updateCartCount);
    return () => {
      window.removeEventListener('hostsuite:cart-updated', updateCartCount);
      window.removeEventListener('storage', updateCartCount);
    };
  }, []);

  return (
    <>
      <motion.header initial={{ y: -14, opacity: 0 }} animate={{ y: 0, opacity: 1 }} transition={{ duration: 0.4 }} className={`sticky top-0 z-40 w-full border-b border-[#E8E8EB] text-[#111111] transition-colors duration-300 ${scrolled ? 'bg-white/95 shadow-[0_5px_24px_rgba(0,0,0,0.06)] backdrop-blur-xl' : 'bg-white'}`}>
        <div className="mx-auto flex h-[72px] max-w-[1440px] items-center justify-between px-5 sm:px-8 lg:px-12">
          <Link href="/" className="group flex items-center gap-2.5" aria-label="HostSuite home">
            <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#5D2A86] text-lg font-extrabold tracking-[-0.08em] text-white">H</span>
            <span className="font-body text-[1.65rem] font-bold tracking-[-0.065em] text-[#111111]">Host<span className="text-[#5D2A86]">Suite</span></span>
            <span className="hidden border-l border-[#E5E5E8] pl-3 text-[10px] font-semibold leading-[1.45] text-[#6B6B72] sm:block">Website care<br />made simple</span>
          </Link>

          <nav className="hidden items-center gap-6 lg:flex" aria-label="Main navigation">
            {NAV_LINKS.map((link) => <Link key={link.href} href={link.href} scroll className="text-[13px] font-semibold text-[#55555C] transition-colors hover:text-[#5D2A86]">{link.label}</Link>)}
          </nav>

          <div className="flex items-center gap-1.5 sm:gap-2">
            <Link href="/search" aria-label="Search HostSuite" className="inline-flex h-10 w-10 items-center justify-center rounded-lg text-[#5D2A86] transition-colors hover:bg-[#F4F4F5]"><Search className="h-5 w-5" /></Link>
            <Link href="/checkout" aria-label="Basket" className="relative inline-flex h-10 w-10 items-center justify-center rounded-lg text-[#5D2A86] transition-colors hover:bg-[#F4F4F5]"><ShoppingBag className="h-5 w-5" />{cartCount > 0 && <span className="absolute -right-0.5 -top-0.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-[#5D2A86] px-1 text-[10px] font-bold text-white">{cartCount > 99 ? '99+' : cartCount}</span>}</Link>
            <Link href="/portal" className="hidden rounded-md px-4 py-2.5 text-[13px] font-semibold text-[#55555C] transition-colors hover:bg-[#F5F5F6] hover:text-[#5D2A86] sm:inline-flex">Sign in</Link>
            <Link href="/#diagnostic" className="hidden min-h-11 items-center justify-center rounded-md bg-[#5D2A86] px-6 text-[13px] font-bold text-white transition-colors hover:bg-[#482069] sm:inline-flex">Get help</Link>
            <button type="button" className="inline-flex h-10 w-10 items-center justify-center rounded-lg text-[#5D2A86] transition-colors hover:bg-[#F4F4F5] lg:hidden" onClick={() => setMobileOpen(true)} aria-label="Open menu" aria-expanded={mobileOpen}><Menu className="h-5 w-5" /></button>
          </div>
        </div>
      </motion.header>

      <AnimatePresence>
        {mobileOpen && <>
          <motion.button type="button" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="fixed inset-0 z-50 bg-black/50 lg:hidden" onClick={() => setMobileOpen(false)} aria-label="Close menu overlay" />
          <motion.aside initial={{ x: '100%' }} animate={{ x: 0 }} exit={{ x: '100%' }} transition={{ type: 'spring', damping: 26, stiffness: 240 }} className="fixed right-0 top-0 z-[60] flex h-full w-80 max-w-[88%] flex-col bg-white p-6 shadow-2xl lg:hidden" aria-label="Mobile navigation">
            <div className="flex items-center justify-between border-b border-[#E8E8EB] pb-5">
              <span className="font-body text-2xl font-bold text-[#5D2A86]">HostSuite menu</span>
              <button type="button" onClick={() => setMobileOpen(false)} className="inline-flex h-10 w-10 items-center justify-center rounded-lg hover:bg-[#F4F4F5]" aria-label="Close menu"><X className="h-5 w-5" /></button>
            </div>
            <nav className="mt-5 flex flex-col" aria-label="Mobile main navigation">
              {NAV_LINKS.map((link) => <Link key={link.href} href={link.href} scroll onClick={() => setMobileOpen(false)} className="border-b border-[#EEEEF0] py-4 text-base font-semibold text-[#222222] hover:text-[#5D2A86]">{link.label}</Link>)}
              <Link href="/portal" onClick={() => setMobileOpen(false)} className="border-b border-[#EEEEF0] py-4 text-base font-semibold text-[#222222] hover:text-[#5D2A86]">Sign in / Client portal</Link>
            </nav>
            <div className="mt-auto space-y-3">
              <Link href="/#diagnostic" onClick={() => setMobileOpen(false)} className="flex min-h-14 items-center justify-center rounded-md bg-[#5D2A86] px-6 py-4 text-base font-bold text-white">Get help</Link>
              <a href={waLink('Hello HostSuite, I need help with my existing website.')} target="_blank" rel="noopener noreferrer" className="flex min-h-11 items-center justify-center gap-2 rounded-md border border-[#D9D9DE] px-5 py-3 text-sm font-semibold text-[#222222]"><MessageCircle className="h-4 w-4 text-[#5D2A86]" /> Talk to our team</a>
              <p className="pt-2 text-center text-[9px] uppercase tracking-[0.14em] text-[#77777D]">By {BRAND.parent}</p>
            </div>
          </motion.aside>
        </>}
      </AnimatePresence>
    </>
  );
}

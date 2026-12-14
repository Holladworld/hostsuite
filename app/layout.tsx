import './globals.css';
import type { Metadata } from 'next';
import { DM_Sans } from 'next/font/google';
import { Toaster } from 'sonner';
import Script from 'next/script';

const interfaceText = DM_Sans({ subsets: ['latin'], weight: ['400', '500', '600', '700', '800'], variable: '--font-dm-sans', display: 'swap' });

export const metadata: Metadata = {
  metadataBase: new URL('https://hostsuite.vobels.com.ng'),
  title: 'HostSuite — Website management, without the technical weight.',
  description: 'Website recovery, business email fixes and ongoing website care for businesses that already have a website. Keep what works. Get dependable support.',
  keywords: ['website management Nigeria', 'website recovery', 'business email support', 'website maintenance', 'HostSuite'],
  openGraph: {
    title: 'HostSuite — Website management, without the technical weight.',
    description: 'Keep the website you already have. Get practical help with access, email, maintenance and ongoing care.',
    type: 'website',
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={interfaceText.variable}>
      <body className="font-body antialiased">
        {process.env.NEXT_PUBLIC_GOOGLE_ADS_CONVERSION_ID && <>
          <Script src={`https://www.googletagmanager.com/gtag/js?id=${process.env.NEXT_PUBLIC_GOOGLE_ADS_CONVERSION_ID}`} strategy="afterInteractive" />
          <Script id="hostsuite-google-ads-tag" strategy="afterInteractive">{`
            window.dataLayer = window.dataLayer || [];
            function gtag(){window.dataLayer.push(arguments);}
            window.gtag = gtag;
            gtag('js', new Date());
            gtag('config', '${process.env.NEXT_PUBLIC_GOOGLE_ADS_CONVERSION_ID}');
          `}</Script>
        </>}
        {children}
        <Toaster position="bottom-right" richColors closeButton toastOptions={{ classNames: { toast: 'font-body' } }} />
      </body>
    </html>
  );
}

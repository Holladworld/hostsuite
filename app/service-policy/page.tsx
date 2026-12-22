import { LegalLayout } from '@/components/legal-layout';
import { BRAND } from '@/lib/constants';

export default function ServicePolicyPage() {
  return (
    <LegalLayout
      title="Managed Service Policy"
      lastUpdated="December 2026"
      sections={[
        { heading: 'What the subscriptions cover', body: [
          'Starter Ops and Managed Growth cover one managed website on a supported website platform or standard managed hosting environment. The service is operational website care, not an unlimited development retainer.',
          'Starter Ops includes up to five corporate email accounts, weekly backup service, one standard migration from a compatible hosting environment at no additional migration service fee, SSL certificate management where supported, basic website health checks, and email and ticket support.',
          'Managed Growth includes up to fifteen corporate email accounts where the selected hosting or email arrangement supports that capacity, daily backup service, migration support subject to the stated credit arrangement, SSL certificate management where supported, website availability monitoring, monthly security and health reviews, scoped performance optimization, an initial Website & Business Audit, Google Analytics 4 setup, Google Search Console setup, and priority WhatsApp support.',
          'An email allowance does not override mailbox or storage limits imposed by a hosting or email provider. If a different email arrangement or hosting upgrade is needed, we will explain any additional cost before proceeding.'
        ]},
        { heading: 'Initial setup delivery target', body: [
          'For Starter Ops and Managed Growth subscriptions, HostSuite targets completion of the agreed initial onboarding and setup within 14 calendar days after the customer has supplied all required website access credentials, content, materials and onboarding information.',
          'The 14-day target applies to the setup tasks expressly included in the selected plan and confirmed during onboarding. The delivery period pauses while required customer information or access is outstanding.',
          'The target does not include major repairs, redesigns, custom development, server-level infrastructure work, unsupported migrations, third-party approval or verification, or work outside the agreed plan scope. If a dependency or technical issue is likely to affect delivery, HostSuite will explain the blocker and revised expectation to the customer.'
        ]},
        { heading: 'Supported environments and exclusions', body: [
          'Standard subscriptions are intended for supported website platforms and ordinary managed hosting, including compatible WordPress, Shopify, Wix, Squarespace, Webflow and similar environments.',
          'VPS, dedicated servers, customer-managed cloud instances, AWS, Azure, Google Cloud, Kubernetes and environments requiring server-level administration are not included in Starter Ops or Managed Growth. These require a separate assessment and written Custom Infrastructure Management quotation.',
          'Custom application development, major redesigns, new features, large content projects, emergency recovery beyond the agreed scope, third-party licence fees, hosting fees and domain registration or renewal fees are not included unless expressly stated in a written quotation.'
        ]},
        { heading: 'Environment declaration and onboarding', body: [
          'Before purchasing a standard subscription, you must confirm that your website uses a supported website platform or standard managed hosting arrangement and does not require server-level infrastructure administration.',
          'If you use a VPS, dedicated server or cloud infrastructure, or you do not know how your website is hosted, contact HostSuite for an assessment before payment.',
          'We verify the website platform and hosting arrangement during onboarding. If the actual environment materially differs from the information supplied, we will explain the issue and offer either a custom-scope upgrade quotation or a refund under the applicable refund terms. We will not automatically upgrade your plan or charge an additional amount without your approval.'
        ]},
        { heading: 'Fair use and additional work', body: [
          'Subscriptions cover the recurring operational tasks and allowances stated in the package description and agreed onboarding scope. They do not include unlimited development, redesigns, content production, integrations or third-party services.',
          'Work outside the agreed scope will be described and quoted separately. We will obtain your approval before beginning chargeable additional work.'
        ]},
        { heading: 'Backups, monitoring and third parties', body: [
          'Backup frequency and monitoring coverage depend on the selected package, website platform and hosting provider. Scheduled backups may be performed manually through the available hosting tools; automated or off-site storage is not included unless expressly confirmed in writing. Backup storage, retention, off-site copies and restoration limits will be confirmed during onboarding; do not assume a backup is a guarantee against every form of data loss.',
          'Availability monitoring can identify certain outages or service failures, but it does not guarantee uninterrupted uptime or automatic resolution. Third-party providers, platforms, registrars and payment services remain subject to their own terms and availability.',
          'We will explain any material platform limitation or additional third-party cost before proceeding.'
        ]},
        { heading: 'Support and response', body: [
          'Starter Ops support is provided through email and the HostSuite ticket system. Managed Growth includes priority WhatsApp support with a target first response within two hours during published support hours. A response or acknowledgement target is not a guarantee that an issue will be resolved within that time. Any applicable service-level commitments will be stated in the customer service schedule or written agreement.'
        ]},
        { heading: 'Environment mismatch, cancellation and refunds', body: [
          'If onboarding confirms that a standard subscription requires server-level administration or otherwise falls materially outside the declared scope, we will pause the affected work and explain the available options.',
          'You may accept a written Custom Infrastructure Management quotation. The quotation will show the custom service price and any eligible credit for unused, comparable services in the remaining subscription period, taking account of work already completed and non-refundable third-party costs.',
          'If you do not accept the custom quotation, you may request a refund under the Terms of Service and applicable law. We will not automatically upgrade your subscription, move your infrastructure or charge an additional amount without your approval.',
          'Refunds for individual services are assessed against the work already completed, any third-party costs incurred and the terms shown before purchase.'
        ]},
        { heading: 'Migration and service credits', body: [
          'Starter Ops includes one standard migration from a compatible hosting environment at no additional migration service fee, subject to access, platform compatibility and a source-environment assessment. Managed Growth migration credits are calculated and confirmed in writing before migration; they do not automatically cover domain, hosting or third-party subscription charges.'
        ]},
        { heading: 'Individual services', body: [
          'One-time setup services and defined-period services are listed separately in the HostSuite Individual Services Catalogue. A defined-period purchase, such as one month of backup or monitoring, does not automatically renew unless a separate recurring-payment consent is expressly obtained.',
          'The Website & Business Audit requires a live website for its website review. If you do not have a website yet, the report focuses on business and market readiness instead. Google Analytics, Search Console and Google Business Profile are third-party products. HostSuite charges for setup work, not for the third-party product itself. Google controls eligibility, account approval, indexing and verification outcomes.'
        ]},
        { heading: 'Custom infrastructure engagements', body: [
          'Custom Infrastructure Management is not a fixed-price catalogue item or standard subscription. Each engagement requires technical assessment, a written scope, a separate onboarding fee where applicable, a recurring management fee where agreed, and separately quoted projects or emergency work.',
          'Cloud, hosting, software licence and third-party provider charges are separate from Vobels management fees unless a written quotation expressly says otherwise.'
        ]},
        { heading: 'Contact', body: [
          `For questions about service scope or eligibility, contact ${BRAND.supportEmail}.`
        ]}
      ]}
    />
  );
}

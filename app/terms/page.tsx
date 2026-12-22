import { LegalLayout } from '@/components/legal-layout';
import { BRAND, WHATSAPP_DISPLAY } from '@/lib/constants';

export default function TermsPage() {
  return (
    <LegalLayout
      title="Terms of Service"
      lastUpdated="December 2026"
      sections={[
        {
          heading: 'Acceptance of Terms',
          body: [
            `By creating an account, placing an order or engaging HostSuite, you agree to these terms. HostSuite is a service brand operated by ${BRAND.parent} (referred to as “HostSuite”, “Vobels”, “we” or “us”).`,
            'The Managed Service Policy and any written quotation or statement of work form part of the agreement for the services they describe. If a written custom quotation conflicts with a general service description, the signed or accepted quotation controls that engagement.'
          ],
        },
        {
          heading: 'Services and scope',
          body: [
            'HostSuite provides website management, hosting and domain services, business email setup, website configuration, monitoring, backup coordination, technical support and individually scoped technical services.',
            'The services included in a subscription are limited to the selected package and its published Managed Service Policy. A subscription is not an unlimited development, redesign, content-production or infrastructure-engineering retainer.',
            'Custom infrastructure work, including VPS, dedicated server and cloud environment administration, requires a separate technical assessment, written scope and quotation. It is not included in Starter Ops or Managed Growth.'
          ],
        },
        {
          heading: 'Customer information and eligibility',
          body: [
            'You must provide accurate information about your website platform, hosting arrangement, domains, email environment and the access needed to deliver the service.',
            'Before purchasing Starter Ops or Managed Growth, you must confirm that your website uses a supported platform or standard managed hosting environment and does not require server-level infrastructure administration. If you use a VPS, dedicated server or cloud infrastructure, or are unsure, contact HostSuite for assessment before payment.',
            'We verify the environment during onboarding. If it materially differs from the information supplied, we may offer a custom-scope upgrade quotation or a refund under the applicable policy. We will not automatically upgrade your package or charge an additional amount without your approval.'
          ],
        },
        {
          heading: 'Fees, billing and renewal',
          body: [
            'Prices are shown in the catalogue or checkout before payment. Applicable checkout fees are displayed before you authorize payment.',
            'Launch subscription offers are annual payments made once for the selected twelve-month service period. They do not automatically renew.',
            'Where standard recurring plans are offered, automatic renewal is optional and requires a separate, affirmative authorization at checkout. If you do not authorize renewal, HostSuite will not automatically charge you for another term. You can turn off an active recurring authorization through the available billing controls.',
            'Individual services may be one-time purchases or purchases for a defined service period. A defined-period purchase does not automatically renew unless a separate recurring-payment consent is expressly obtained.',
            'Hosting, domain registration and renewal, cloud infrastructure, third-party software licences and other provider charges are separate unless the order or written quotation expressly includes them.'
          ],
        },
        {
          heading: 'Additional work and quotations',
          body: [
            'Work outside the selected package or purchased service scope will be described and quoted separately. We will obtain your approval before beginning chargeable additional work.',
            'Custom infrastructure engagements may include a separate assessment, onboarding, recurring management fee and project or emergency charges. Provider and cloud bills remain separate from Vobels management fees unless the quotation expressly states otherwise.'
          ],
        },
        {
          heading: 'Backups, availability and third-party services',
          body: [
            'Backup frequency, storage, retention and restoration arrangements depend on the purchased service, platform and hosting provider. The applicable arrangements will be confirmed during onboarding. Backups reduce risk but do not guarantee that every item of data can be recovered.',
            'Website availability monitoring may be delivered through UptimeRobot. To send monitoring alerts, HostSuite may create an email alert contact using the account email address you supplied. You may need to verify that address with the monitoring provider before email alerts are delivered.',
            'Monitoring and response services do not guarantee uninterrupted availability or a particular resolution time. Third-party platforms, registrars, hosting providers, payment processors and cloud providers operate under their own terms and availability commitments.',
            'Any support acknowledgement target is not a promise that the underlying issue will be resolved within that period. Applicable support hours and service levels will be stated in the Managed Service Policy or an agreed service schedule.'
          ],
        },
        {
          heading: 'Cancellation and refunds',
          body: [
            'You may disable an authorized automatic renewal using the available billing controls. This stops the next scheduled renewal; the service already paid for remains available through its paid period unless suspended for a permitted reason.',
            'Refund requests are assessed under the published Managed Service Policy, the service status, any work already completed and applicable law. Where an environment is found to be outside a standard package, we will present the available custom quotation or refund path before making a change.',
            'Third-party provider charges, completed work and non-refundable third-party purchases may affect the amount refundable where permitted by law and disclosed before purchase.'
          ],
        },
        {
          heading: 'Customer responsibilities and access',
          body: [
            'You must own or have authority to manage the website, domain, hosting account and other assets you ask us to work on. You must provide timely access and accurate instructions.',
            'You remain responsible for the legality and accuracy of your website content, business information and customer data. You should maintain your own copies of important business records and promptly notify us of material changes to your environment.',
            'We use access only as reasonably necessary to perform the agreed services and may use specialist contractors or service providers where appropriate, subject to suitable confidentiality and security obligations.'
          ],
        },
        {
          heading: 'Intellectual property',
          body: [
            'You retain ownership of your domain names, website content, business data and materials you supply. Ownership and licensing of custom work, third-party themes, plugins, software and other deliverables will be described in the applicable quotation or service agreement.',
            'Third-party products remain subject to their respective licences and terms.'
          ],
        },
        {
          heading: 'Limitation of liability',
          body: [
            `To the maximum extent permitted by Nigerian law, ${BRAND.parent} is not liable for indirect or consequential loss, including loss of profit, revenue, business opportunity or data arising from circumstances outside our reasonable control.`,
            'We are not responsible for outages, policy changes, account suspensions or failures caused by third-party providers, registries, platforms, networks or customer-controlled systems. Nothing in these terms excludes liability that cannot lawfully be excluded.'
          ],
        },
        {
          heading: 'Governing law and contact',
          body: [
            'These terms are governed by the laws of the Federal Republic of Nigeria. Disputes are subject to the jurisdiction of the courts of Lagos State, unless otherwise agreed in writing.',
            `For questions about these terms, contact ${BRAND.supportEmail} or WhatsApp ${WHATSAPP_DISPLAY}.`
          ],
        },
      ]}
    />
  );
}

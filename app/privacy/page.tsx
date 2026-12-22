import { LegalLayout } from '@/components/legal-layout';
import { BRAND } from '@/lib/constants';

export default function PrivacyPage() {
  return (
    <LegalLayout
      title="Privacy Policy"
      lastUpdated="December 2026"
      sections={[
        {
          heading: 'Overview',
          body: [
            `HostSuite, operated by ${BRAND.parent}, respects your privacy. This policy explains what information we collect, why we use it, how it may be shared and the choices available to you.`,
          ],
        },
        {
          heading: 'Information We Collect',
          body: [
            'Enquiry and order information: We may collect your name, business name, email address, telephone or WhatsApp number, website address, selected services, order details and information you provide when requesting an assessment or quotation.',
            'Account and billing information: We process account identifiers, authentication information, payment references, invoices, subscription selections and renewal consent records. Payment card or bank credentials are handled by the selected payment provider and are not stored by HostSuite as raw payment credentials.',
            'Website and infrastructure information: When needed to deliver a service, we may record website URLs, platform and hosting details, domain records, service configuration, monitoring events, backup status and support history.',
            'Technical information: We may collect security and diagnostic logs such as IP addresses, request timestamps, browser or device information and related event data to operate and protect the service.'
          ],
        },
        {
          heading: 'How We Use Information',
          body: [
            'To provide the services you purchase or request, assess eligibility, prepare quotations and communicate about your orders.',
            'To operate customer accounts, process payments, manage subscriptions and record explicit renewal choices.',
            'To monitor, maintain, troubleshoot and protect websites and services where you have authorized us to do so.',
            'To respond to support requests, meet legal obligations, prevent fraud and improve service reliability.',
            'We do not sell your personal information.'
          ],
        },
        {
          heading: 'Access Credentials and Security',
          body: [
            'Where technical work requires access to your website, hosting or platform account, we request only the access reasonably necessary for that work. We apply access controls and limit access to authorized personnel and service providers involved in delivery.',
            'Do not send passwords or secret keys through public forms or ordinary support messages unless we have provided an approved secure method. You should revoke temporary access when it is no longer required.',
            'We use reasonable technical and organizational safeguards, but no online service or transmission method can be guaranteed completely secure.'
          ],
        },
        {
          heading: 'Data Sharing and Service Providers',
          body: [
            'We may share the minimum information necessary with payment processors, hosting and domain providers, cloud and database infrastructure providers, monitoring or backup services, communication providers and specialist contractors who help deliver the services you request.',
            'For website monitoring, we share the monitored website URL and the account email address needed to create an alert contact with UptimeRobot. UptimeRobot processes monitor status and incident data and sends verification, outage and recovery emails to the alert contacts assigned to the monitor. Monitoring status and incident metadata are also returned to HostSuite for display in your customer portal.',
            'These providers may process information in Nigeria or other countries under their own privacy and security terms. We do not authorize service providers to use your information for unrelated purposes.'
          ],
        },
        {
          heading: 'Data Retention',
          body: [
            'We retain enquiry, order, billing and service records for as long as reasonably necessary for service delivery, accounting, dispute resolution, security and legal compliance.',
            'When information is no longer required, we take reasonable steps to delete it or remove identifying details, subject to legal retention requirements and backup cycles.'
          ],
        },
        {
          heading: 'Your Choices and Rights',
          body: [
            'You may request access to or correction of personal information we hold about you, and may request deletion where applicable law permits.',
            'You may contact us to ask questions about how your information is used or to raise a privacy concern. Some information must be retained to complete transactions, meet legal obligations or protect legitimate interests.'
          ],
        },
        {
          heading: 'Cookies and Analytics',
          body: [
            'HostSuite may use essential cookies or similar technologies for authentication, session management, security and core website functions. Where analytics tools are enabled, they are used to understand service usage and improve the website.'
          ],
        },
        {
          heading: 'International Transfers',
          body: [
            'Some service providers may process information outside Nigeria. Where this occurs, we take reasonable steps to use providers and safeguards appropriate to the nature of the information and applicable data-protection requirements.'
          ],
        },
        {
          heading: 'Changes and Contact',
          body: [
            'We may update this policy when our services or legal obligations change. The last-updated date above indicates the latest revision.',
            `For privacy questions or data requests, contact ${BRAND.supportEmail}.`
          ],
        },
      ]}
    />
  );
}

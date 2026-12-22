-- Customer-facing guide: getting started with the HostSuite platform.
-- Keep unpublished until reviewed in Admin → Content.
INSERT INTO public.knowledge_base (title, slug, category, excerpt, content, published)
VALUES (
  'How to Use HostSuite: A Customer Guide',
  'how-to-use-hostsuite-platform',
  'Getting Started',
  'A step-by-step introduction to your HostSuite account, dashboard, services, orders, billing, support and learning resources.',
  $article$
# Welcome to HostSuite

HostSuite is your customer portal for exploring website and business technology services, placing orders and keeping track of the services you have with Vobels. You do not need to understand hosting or web development to get started.

The exact tools shown in your account depend on the services you have purchased, their fulfilment status and your account permissions.

## 1. Create your account and sign in

1. Open the HostSuite website.
2. Choose the sign-up or sign-in option.
3. Register with an email address you can access and use a secure password.
4. Follow any email verification or sign-in instructions shown.
5. After signing in, open your customer dashboard.

Use the same account when returning to check your orders, invoices and services. If you cannot sign in, use the password recovery option on the sign-in page. Do not share your password or verification codes with anyone.

## 2. Get familiar with your dashboard

Your dashboard is the starting point for your HostSuite account. Use the navigation and account sections available to you to find your services and account activity.

Depending on your account and the features available, you may be able to:

- Review your account and service overview.
- Find purchased services and their current status.
- View orders, invoices and payment information.
- Access eligible service-management areas.
- Open support requests or find contact options.
- View notifications and important service updates.

A service may show a status such as pending, processing, active or completed. These statuses describe different stages. For example, a paid service that requires manual setup may remain in processing while the Vobels team carries out the agreed work. Payment alone does not mean that every service has already been provisioned or completed.

## 3. Explore services before ordering

Browse the services available on HostSuite and read each description before adding it to your basket.

HostSuite may offer different types of services, including:

- Domain registration, renewal or transfer where the extension and supplier route are configured for purchase.
- Web hosting plans.
- Website management and technical support subscriptions.
- Individual setup services, such as eligible WordPress or business email setup.
- Optional services such as backups or website availability monitoring when they are available for purchase.

Availability is shown in the catalogue. Some services may be displayed as coming soon while their delivery process is being prepared. A coming-soon service cannot be purchased until HostSuite enables it.

For domain searches, check the exact domain and extension shown in the results. Availability and pricing depend on the registry, supplier coverage and the current catalogue. A search result is not a completed registration: the domain is secured only after the order has been successfully processed and registration confirmed.

## 4. Add services to your basket and check out

1. Select the service or product you want.
2. Review its description, billing period, price and any options.
3. Add it to your basket.
4. Open the basket and check that the items, quantities and totals are correct.
5. Continue to checkout and provide the information requested.
6. Review the final amount and applicable checkout fees before confirming payment.
7. Complete payment using an available payment method and return to HostSuite to check the order status.

Do not submit a second payment just because a payment page takes time to return. First check the order or payment status in your account, then contact support if the result is unclear.

Some services require information or access before fulfilment can begin. Provide only the details requested for that service and share credentials securely through an approved method—not in a public message.

## 5. Track orders and service setup

After checkout, use your account's order, billing or service areas to review progress.

Some services can be provisioned automatically after confirmed payment. Others require manual review, setup information or work by the Vobels team. For a manual service:

1. Check the order or service status.
2. Read any setup instructions or requests for information.
3. Provide the required details and access securely.
4. Allow the team to carry out the agreed work.
5. Check the service status and any completion message.

If a service is waiting for information from you, responding promptly helps avoid delays. If you are unsure what is required, contact support and reference the relevant order.

## 6. Understand subscriptions and individual services

A subscription provides the services and inclusions stated in its current plan description. An individual service is purchased separately for its stated scope and billing period.

Some services may be available in a subscription as well as individually. HostSuite checks the entitlements attached to your active subscription and purchases so that you can access the services included in your package without buying the same covered entitlement again.

Access to optional dashboard features is based on an active, paid entitlement. For example, backup or website availability monitoring controls should only be available when the service is included in your active package or purchased individually and activated for your account.

Read the plan or service description carefully. Frequencies and coverage matter: a weekly backup inclusion is not the same entitlement as daily backups. When a subscription expires or an individual service period ends, access may change according to the applicable renewal and cancellation terms.

Do not assume that a service renews automatically. Check its billing terms and your account for the renewal status and any consent required.

## 7. Find help and learn how to manage your website

HostSuite connects customers to two complementary learning resources:

- **HostSuite Help Centre:** product-specific instructions for using the platform and understanding HostSuite services, orders, domains, hosting, email and troubleshooting.
- **Vobels Blog:** broader educational articles about websites, business technology, digital operations and related topics.

Use the HostSuite search to look across eligible public HostSuite Help Centre content, HostSuite service information and published Vobels Blog articles. Search results identify their source and take you to the original article or service page. Vobels Blog articles remain on Vobels; HostSuite guides remain in the Help Centre. The same article is not copied into both libraries.

You can also browse the Help Centre by category. If you cannot find an answer, use the support options shown on the HostSuite website or in your account.

## 8. Contact support effectively

When asking for help, include:

- The email address associated with your HostSuite account.
- The relevant order, invoice or service reference, if available.
- The website or domain affected.
- What you were trying to do.
- The error message or unexpected result.
- The steps you have already tried.

Never include your password, one-time verification code, full payment-card details or other sensitive authentication information in a support message.

## 9. Keep your account secure

- Use a strong, unique password.
- Keep access to your registered email account secure.
- Sign out on shared devices.
- Give Vobels only the access needed to deliver the service.
- Keep ownership and control of your domain and third-party platform accounts.
- Review order details and payment totals before confirming checkout.

## A simple way to get started

If you are new to HostSuite, start by creating your account, exploring the service catalogue and reading the relevant service description. Add only the services you need, complete checkout, and use your dashboard to follow the order through to fulfilment. When you need guidance, search both the HostSuite Help Centre and Vobels Blog from HostSuite.
$article$,
  false
)
ON CONFLICT (slug) DO UPDATE
SET
  title = EXCLUDED.title,
  category = EXCLUDED.category,
  excerpt = EXCLUDED.excerpt,
  content = EXCLUDED.content;

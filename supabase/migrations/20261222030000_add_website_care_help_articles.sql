-- Add customer-facing Help Centre drafts explaining website care services.
-- Keep these unpublished so the existing Admin → Content workflow controls publication.
INSERT INTO public.knowledge_base (title, slug, category, excerpt, content, published)
VALUES
(
  'Website Maintenance, Backup and Monitoring: What Is the Difference?',
  'website-maintenance-backup-monitoring-differences',
  'Getting Started',
  'Understand what ongoing website care, recovery backups and uptime monitoring each do, and when you may need one or more of them.',
  $article$
## Three services that solve different problems

Website maintenance, website backup and website availability monitoring work together, but they are not the same service.

- **Website Maintenance & Care** is the active work of keeping a website healthy: checking it, applying supported updates and handling agreed technical fixes.
- **Website Backup** creates copies of website files and databases so a previous version may be recovered if something goes wrong.
- **Website Availability Monitoring** checks whether a website can be reached and reports when it appears unavailable or recovers.

## A practical example

Imagine a software update causes a website to stop loading.

- Maintenance investigates the update and, if the work is within the agreed scope and access is available, works on the fault.
- Backup provides a previous recovery copy that may be restored if the copy is recent and usable.
- Monitoring detects that the website is not responding and sends an availability alert.

Monitoring detects an availability problem; it does not repair the website. A backup provides a recovery point; it does not automatically maintain the website. Maintenance does not replace a reliable backup.

## Can I buy them separately?

Yes. They are distinct services. A customer may purchase an eligible service individually or receive it as an inclusion in an active HostSuite subscription. Access is based on the services and coverage attached to the customer's active order or subscription.

If an active package already includes a service at a stated level, the same covered service should not need to be purchased again separately. Check the package description and your dashboard for the actual entitlement.

## Which should I choose?

- Choose maintenance if you need someone to carry out agreed technical care and updates.
- Choose backup if you want recovery copies in case of accidental changes, failures or other data loss.
- Choose monitoring if you want to know when your website becomes unavailable and when it returns.
- Consider combining them when you need active care, recovery protection and availability alerts.

The exact coverage, frequency, retention, response arrangements and exclusions depend on the service description attached to your order.
$article$,
  false
),
(
  'Website Maintenance for WordPress, Custom-Coded and Hosted Websites',
  'website-maintenance-by-platform',
  'Hosting Guides',
  'HostSuite maintenance is platform-aware. Learn what can be maintained on WordPress, custom-coded sites, Shopify, Wix and other platforms.',
  $article$
## Maintenance is not limited to WordPress

Websites are built on different platforms and technologies. HostSuite assesses the website type and available access before agreeing on maintenance tasks. The work that can safely be performed depends on the platform, hosting arrangement, permissions and service scope.

## WordPress websites

Depending on the agreed scope and access, maintenance may include:

- Updating WordPress core, themes and plugins.
- Checking compatibility and important pages after updates.
- Reviewing forms and key website functions.
- Basic security and configuration checks.
- Investigating common WordPress errors.

An update is not automatically safe for every website. High-risk changes may require a backup, staging environment, client approval or a separately quoted task.

## Custom-coded websites

Examples include websites built with PHP, Laravel, Next.js, React or static-site tools. Depending on the technology and access provided, maintenance may include:

- Checking key pages, forms and website functionality.
- Investigating errors and fixing agreed bugs.
- Reviewing and applying supported dependency or framework updates.
- Checking integrations and API connections.
- Reviewing performance and deployment health.
- Managing a deployment when the required repository and hosting access are available.

Some changes require source-code repository access, deployment permissions, environment configuration or the original developer's documentation. HostSuite cannot safely promise code changes without the access and information needed to make them.

## Shopify, Wix and other hosted website builders

These platforms control much of the underlying infrastructure. Maintenance is therefore limited to the settings and capabilities the platform makes available and the permissions the customer grants.

Possible tasks include:

- Checking important pages and customer journeys.
- Reviewing forms, checkout or integrations where applicable.
- Checking broken links and visible website issues.
- Reviewing permitted platform settings and content configuration.
- Identifying platform-side problems that need the provider's support.

HostSuite cannot directly change a hosted platform's underlying source code or repair an outage inside the platform provider's infrastructure.

## What we need from you

Before work begins, we may ask for:

- Your website address and platform or framework.
- Your hosting provider or platform account details.
- The appropriate administrator, collaborator or repository access.
- A description of important website functions and known issues.
- Approval for changes that could affect visitors, orders, email or stored data.

Share access securely. Do not send passwords in public messages. Use limited-permission accounts where the platform supports them.

## What if my website uses an unfamiliar platform?

HostSuite will review the technology and access first. We may accept the work, narrow the scope, recommend the platform provider's support or provide a separate assessment and quotation. We will not assume that every platform supports the same maintenance operations.
$article$,
  false
),
(
  'Website Maintenance Scope, Access and Work That Is Quoted Separately',
  'website-maintenance-scope-and-access',
  'Getting Started',
  'See what routine maintenance can cover, what requires advanced access, and which changes are treated as separate development work.',
  $article$
## Standard maintenance

A standard maintenance arrangement may cover agreed routine care such as:

- Periodic checks of important pages and website functions.
- Supported routine updates for the website's platform and components.
- Basic checks of forms, links and common errors.
- Review of obvious security or performance warnings.
- A summary of findings and recommended next steps.

The exact tasks and frequency must be stated in the service description or agreed scope. A standard plan is not an unlimited development retainer.

## Advanced maintenance

Some work needs deeper technical access or additional investigation. Examples include:

- Debugging application code or complex plugin conflicts.
- Server, DNS, database or deployment configuration.
- API, payment, email or third-party integration troubleshooting.
- Major performance investigations.
- Complex security incidents or malware remediation.

These tasks may require a separate assessment, approval, quote or service order before work begins.

## Development and content work

New features, redesigns, new pages, major layout changes, large content uploads, ecommerce changes and substantial integrations are development or content projects. They are not automatically included in routine maintenance. HostSuite will define and price this work separately.

## Maintenance does not automatically include backup or monitoring

Backup and availability monitoring are separate services unless your active subscription or order explicitly includes them.

- Backup coverage should state what is copied, how often copies are created, how long they are retained and what restoration assistance is included.
- Monitoring coverage should state which website is checked, the checking arrangement and which notifications are provided.
- An uptime alert does not mean HostSuite has repaired the issue. Repair work follows the applicable maintenance scope or a separate quote.

## Access and customer responsibilities

You may need to provide appropriate administrator, hosting, repository or platform access. You should retain ownership of your domain, hosting and platform accounts and provide accurate contact details. HostSuite may request a backup or approval before risky changes.

If access is unavailable, incomplete or controlled by another provider, some tasks may be delayed or unavailable. We will explain the limitation rather than claim that work has been completed.

## Before work starts

The agreed service description or work order should identify the website, platform, included tasks, service frequency, access requirements, exclusions and any response or delivery targets. Work outside that scope is discussed and quoted before it is undertaken.
$article$,
  false
)
ON CONFLICT (slug) DO UPDATE
SET
  title = EXCLUDED.title,
  category = EXCLUDED.category,
  excerpt = EXCLUDED.excerpt,
  content = EXCLUDED.content;


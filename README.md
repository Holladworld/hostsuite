# HostSuite

HostSuite is a website management and support platform for business owners. It helps customers get help with existing websites, recover access, resolve website and business-email issues, manage domains and hosting, and request ongoing website care.

HostSuite is designed around website management and customer support—not simply selling hosting. Customers can start with the website diagnostic, understand the work required, and continue through the customer portal.

## Core customer journeys

- **Website diagnostic:** describe a website issue or support need and submit a request for assessment.
- **Website management:** request fixes, recovery help, maintenance, and ongoing support for an existing website.
- **Domain and hosting:** explore domain and hosting options and request help with renewals or setup.
- **Customer portal:** create an account, provide customer profile details, and manage requests and service activity.
- **Support operations:** review incoming requests and manage the customer support lifecycle.

## Technology

- Next.js
- OpenNext for Cloudflare Workers
- Cloudflare Workers
- Supabase for application data and authentication

## Development

Install dependencies:

```bash
npm ci
```

Run the local development server:

```bash
npm run dev
```

Create the Cloudflare-compatible build:

```bash
npm run build:cloudflare
```

Preview the Cloudflare build locally:

```bash
npm run preview:cloudflare
```

Deploy using the production deployment script:

```bash
npm run deploy:cloudflare
```

The Cloudflare build command used by the connected build pipeline is:

```bash
npm run build:cloudflare
```

The production deploy command is:

```bash
npx opennextjs-cloudflare deploy
```

## Branch and deployment workflow

- **`main`** is the production branch. Changes merged into `main` are eligible to trigger the production build and deployment in Cloudflare.
- **`staging`** is the testing branch. Use it to validate changes before promoting them to `main`.
- Pull requests should be reviewed and tested before production promotion.
- A successful build is not the same as a successful deployment. Confirm the Cloudflare deployment status after each production change.

Cloudflare branch settings should keep `main` as the Production branch and use `staging` for preview deployments.

## Runtime configuration

Configure application credentials and service bindings through the appropriate Cloudflare runtime variables, secrets, and bindings, and through the relevant Supabase project configuration. Never commit API keys, access tokens, service-role keys, payment secrets, or other credentials to this repository.

Before deploying a new environment, verify that its required runtime variables, secrets, database access, and external service configuration are present. Production and preview environments may require different values.

## Database and security

Database changes are maintained as ordered Supabase migrations in the repository. Apply the migrations to the intended Supabase project and verify the resulting schema before relying on new database-backed features. Keep migration history consistent with the migrations actually applied; do not manually fabricate migration-history records.

Customer profile data and customer-owned records must remain scoped to the authenticated owner. Preserve and review the relevant Row Level Security (RLS) policies when changing database access.

## Operational guidance

1. Develop and validate changes on a feature branch.
2. Review and test the proposed changes, including required database migrations.
3. Merge approved changes into `main` when ready for production.
4. Confirm that Cloudflare builds and deploys the intended `main` commit.
5. Apply any pending Supabase migrations to the intended Supabase project and verify the resulting tables, policies, and functions.
6. Check application behavior and logs after deployment.

Do not treat skipped preview builds as production deployments, and do not assume that a successful compile means runtime configuration, database migrations, or external services are working...

## Deployment verification note

A documentation-only commit to the production branch can be used to request a fresh Cloudflare build without changing application behavior. After the build, verify the deployed commit and test the portal authentication page.

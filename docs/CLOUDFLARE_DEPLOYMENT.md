# HostSuite on Cloudflare

HostSuite is a full-stack Next.js application with server routes, middleware, Supabase access, billing webhooks and provider integrations. It should be deployed to **Cloudflare Workers with the OpenNext adapter**, not as a static Pages export.

Cloudflare's current guidance recommends vinext for new Next.js applications. This repository remains on its existing Next.js version for now, so this change uses the documented OpenNext deployment path without changing the application's framework version.

## Local checks

```bash
npm run typecheck
npm run lint
npm test
npm run build
```

To build and preview the Cloudflare runtime locally:

```bash
npm run preview:cloudflare
```

To deploy from a machine already authenticated with Cloudflare:

```bash
npm run deploy:cloudflare
```

## Cloudflare Workers Builds

Connect the GitHub repository to Cloudflare Workers Builds and use:

- **Production branch:** `staging` while HostSuite is being tested
- **Build command:** `npm run build:cloudflare`
- **Deploy command:** `npx wrangler deploy`

The repository's `wrangler.jsonc` points Wrangler at the OpenNext worker output and static asset directory.

Do not put provider, payment, Supabase secret, AI, or other secrets in the repository. Configure them as Cloudflare Worker secrets and environment variables.

### Supabase environment variables

HostSuite follows Supabase's current Next.js variable convention. Configure these four names in both Preview and Production, using the matching project credentials:

| Variable | Cloudflare setting | Value |
| --- | --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | Build variable and Worker variable | Supabase project URL |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Build variable and Worker variable | Supabase publishable key (`sb_publishable_...`) |
| `SUPABASE_URL` | Worker variable | The same Supabase project URL; used by server-only admin operations |
| `SUPABASE_SECRET_KEY` | Worker secret only | Supabase secret key (`sb_secret_...`); never expose to browser or build output |

There are three actual values: project URL, publishable key, and secret key. The project URL is entered twice because Next.js browser/auth code reads the `NEXT_PUBLIC_*` name while the server-only admin client reads `SUPABASE_URL`. The publishable key is entered once, under the Next.js public name recommended by Supabase. Do not add a separate `SUPABASE_PUBLISHABLE_KEY` variable for this application.

The two `NEXT_PUBLIC_*` values must be available during the Next.js/Cloudflare build because Next.js inlines public environment variables into browser assets. The secret key must remain a Worker runtime secret and must never use a `NEXT_PUBLIC_` name.

The code temporarily retains compatibility fallbacks for the older `NEXT_PUBLIC_SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_ROLE_KEY` names. Prefer the names above for new configuration. `SUPABASE_JWKS_URL` is not currently read by this application and does not need to be configured for these Supabase clients.

## HostSuite custom domain

After the Worker is deployed, add:

`hostsuite.vobels.com.ng`

as a custom domain for the HostSuite Worker in Cloudflare. DNS is managed by Cloudflare for `vobels.com.ng`; do not replace or modify the existing apex-domain configuration.

For the first test, keep `staging` as the deployed branch. Production promotion can be handled separately after end-to-end QA.

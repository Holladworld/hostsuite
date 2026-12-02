# Staging-to-main reconciliation

This branch is based on the current `main` commit and is intended to consolidate staging features without replacing newer production fixes.

## Included

- Managed-plan subscription lifecycle and corrected launch/standard pricing from the subscription reconciliation work.
- Quarterly billing and explicit, separate opt-in for automatic renewal on standard plans. Launch terms remain annual, one-time and non-renewing.
- Customer profile fields at signup and a profile table migration.
- Customer-care tickets, diagnostic conversion, revisioned quotes and customer quote checkout.
- Ticket quote payment settlement in the existing Paystack and Flutterwave webhook flows.
- Guided domain, hosting and business-email catalogue and purchase UI, with strict server-side checkout validation.
- Environment-based WhatsApp contact configuration.

## Preserved from main

- Server-side diagnostic lead persistence and restricted lead access.
- Atomic checkout, webhook event claims, payment verification, fulfilment jobs and retry handling.
- Existing payment provider integrations and the stronger operations/reconciliation dashboard.
- Canonical Supabase environment variable names and all historical migrations already present on main.

## Migration approach

The customer-care, quote-revision and customer-profile SQL from staging is consolidated into the new forward migration:

`20261202150000_staging_customer_care_profiles.sql`

The older migration files already on main are not edited or replayed. The staging migration that redefines generic checkout, settlement, webhook-claim and provisioning functions is deliberately not copied because those responsibilities are already handled by newer main migrations. The ticket quote settlement function is integrated into the existing verified webhook path instead.

## Still requiring review

- Provider-specific provisioning changes from staging must be compared with the main implementation before any replacement. Main currently preserves unknown provider outcomes as a reconciliation state to prevent duplicate registrations or purchases.
- Presentation-only homepage and design changes are not copied wholesale because they conflict with the current HostSuite visual direction.
- Supabase migration compatibility, CI/build, and live provider checkout/renewal tests remain outstanding.

No production migration has been applied and no production deployment has been performed by this branch.

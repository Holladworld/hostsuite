-- Managed-plan lifecycle metadata and server-only provider credentials.
ALTER TABLE public.billing_subscriptions
 ADD COLUMN IF NOT EXISTS source_order_id uuid REFERENCES public.billing_orders(id) ON DELETE SET NULL,
 ADD COLUMN IF NOT EXISTS provider text CHECK(provider IN ('paystack','flutterwave')),
 ADD COLUMN IF NOT EXISTS service_terms_accepted_at timestamptz,
 ADD COLUMN IF NOT EXISTS service_terms_version text,
 ADD COLUMN IF NOT EXISTS renewal_consent_at timestamptz,
 ADD COLUMN IF NOT EXISTS renewal_terms_version text,
 ADD COLUMN IF NOT EXISTS current_period_start timestamptz,
 ADD COLUMN IF NOT EXISTS current_period_end timestamptz,
 ADD COLUMN IF NOT EXISTS cancel_at_period_end boolean NOT NULL DEFAULT false,
 ADD COLUMN IF NOT EXISTS last_payment_at timestamptz,
 ADD COLUMN IF NOT EXISTS failed_payment_count integer NOT NULL DEFAULT 0,
 ADD COLUMN IF NOT EXISTS last_payment_error text;
CREATE UNIQUE INDEX IF NOT EXISTS idx_billing_subscriptions_source_order ON public.billing_subscriptions(source_order_id);
CREATE TABLE IF NOT EXISTS public.billing_subscription_provider_credentials (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 order_id uuid UNIQUE REFERENCES public.billing_orders(id) ON DELETE CASCADE,
 subscription_id uuid UNIQUE REFERENCES public.billing_subscriptions(id) ON DELETE CASCADE,
 provider text NOT NULL CHECK(provider IN ('paystack','flutterwave')),
 provider_subscription_id text, provider_subscription_token text, provider_plan_id text,
 provider_customer_email text, provider_next_billing_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_billing_subscription_provider_id
 ON public.billing_subscription_provider_credentials(provider,provider_subscription_id)
 WHERE provider_subscription_id IS NOT NULL;
ALTER TABLE public.billing_subscription_provider_credentials ENABLE ROW LEVEL SECURITY;
-- No anon/authenticated policies: provider credentials are backend-only.

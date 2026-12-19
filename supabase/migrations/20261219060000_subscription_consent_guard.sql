ALTER TABLE public.billing_subscriptions
  ALTER COLUMN auto_renew SET DEFAULT false;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid='public.billing_subscriptions'::regclass
      AND conname='billing_subscriptions_auto_renew_requires_consent'
  ) THEN
    ALTER TABLE public.billing_subscriptions
      ADD CONSTRAINT billing_subscriptions_auto_renew_requires_consent
      CHECK (
        auto_renew=false
        OR (
          renewal_consent_at IS NOT NULL
          AND service_terms_accepted_at IS NOT NULL
          AND provider IS NOT NULL
        )
      );
  END IF;
END $$;

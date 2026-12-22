-- Read-only assertions run only against the disposable local Supabase database in CI.
DO $$
DECLARE
  missing_objects text[];
  missing_columns text[];
  migration_count integer;
BEGIN
  SELECT array_agg(required.object_name)
  INTO missing_objects
  FROM unnest(ARRAY[
    'public.billing_products',
    'public.billing_orders',
    'public.billing_order_items',
    'public.billing_invoices',
    'public.billing_entitlements',
    'public.billing_subscriptions',
    'public.billing_subscription_provider_credentials',
    'public.billing_fulfillment_jobs',
    'public.customer_profiles',
    'public.ticket_quote_revisions',
    'public.hosting_supplier_records',
    'public.hosting_fulfilment_events'
  ]) AS required(object_name)
  WHERE to_regclass(required.object_name) IS NULL;

  IF missing_objects IS NOT NULL THEN
    RAISE EXCEPTION 'Missing required tables: %', array_to_string(missing_objects, ', ');
  END IF;

  SELECT array_agg(required.table_name || '.' || required.column_name)
  INTO missing_columns
  FROM (VALUES
    ('billing_subscriptions', 'last_order_id'),
    ('billing_subscriptions', 'source_order_id'),
    ('billing_subscriptions', 'renewal_consent_at'),
    ('billing_subscriptions', 'cancel_at_period_end'),
    ('support_tickets', 'lead_id'),
    ('support_tickets', 'quote_status'),
    ('customer_profiles', 'user_id'),
    ('ticket_quote_revisions', 'revision'),
    ('service_instances', 'fulfilment_stage'),
    ('service_instances', 'fulfilment_customer_note'),
    ('service_instances', 'fulfilment_updated_at'),
    ('hosting_supplier_records', 'internal_failure_reason')
  ) AS required(table_name, column_name)
  WHERE NOT EXISTS (
    SELECT 1
    FROM information_schema.columns c
    WHERE c.table_schema = 'public'
      AND c.table_name = required.table_name
      AND c.column_name = required.column_name
  );

  IF missing_columns IS NOT NULL THEN
    RAISE EXCEPTION 'Missing required columns: %', array_to_string(missing_columns, ', ');
  END IF;

  IF to_regprocedure('public.settle_verified_billing_order(uuid,text,text,numeric,text)') IS NULL
    OR to_regprocedure('public.claim_billing_webhook_event(text,text,text,jsonb)') IS NULL
    OR to_regprocedure('public.prepare_billing_order_fulfillment(uuid)') IS NULL
    OR to_regprocedure('public.set_managed_plan_pricing_stage(text)') IS NULL
    OR to_regprocedure('public.create_managed_plan_checkout_order(uuid,uuid,text,text,text,text,jsonb)') IS NULL
    OR to_regprocedure('public.create_ticket_quote_order(uuid,uuid,uuid,text)') IS NULL
    OR to_regprocedure('public.convert_diagnostic_lead_to_ticket_with_quote(uuid,uuid,text,numeric,text,uuid)') IS NULL THEN
    RAISE EXCEPTION 'One or more required payment/customer-care database functions are missing';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.billing_products'::regclass
      AND conname = 'billing_products_interval_check'
      AND pg_get_constraintdef(oid) ILIKE '%quarterly%'
  ) OR NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.billing_subscriptions'::regclass
      AND conname = 'billing_subscriptions_interval_check'
      AND pg_get_constraintdef(oid) ILIKE '%quarterly%'
  ) THEN
    RAISE EXCEPTION 'Quarterly billing constraints are missing';
  END IF;

  IF (SELECT count(*) FROM public.billing_products
      WHERE product_type='managed_service'
        AND billing_mode='subscription'
        AND metadata->>'plan_key' IN ('starter_ops','managed_growth')
        AND metadata->>'pricing_stage' IN ('launch','standard')) <> 8
    OR EXISTS (
      SELECT 1 FROM public.billing_products
      WHERE product_type='managed_service'
        AND billing_mode='subscription'
        AND metadata->>'plan_key' IN ('starter_ops','managed_growth')
        AND (
          (metadata->>'pricing_stage'='launch'
            AND (interval <> 'yearly'
              OR price <> CASE metadata->>'plan_key' WHEN 'starter_ops' THEN 120000 ELSE 216000 END
              OR active IS DISTINCT FROM true))
          OR
          (metadata->>'pricing_stage'='standard'
            AND (price <> CASE
              WHEN metadata->>'plan_key'='starter_ops' AND interval='monthly' THEN 30000
              WHEN metadata->>'plan_key'='starter_ops' AND interval='quarterly' THEN 90000
              WHEN metadata->>'plan_key'='starter_ops' AND interval='yearly' THEN 360000
              WHEN metadata->>'plan_key'='managed_growth' AND interval='monthly' THEN 70000
              WHEN metadata->>'plan_key'='managed_growth' AND interval='quarterly' THEN 210000
              WHEN metadata->>'plan_key'='managed_growth' AND interval='yearly' THEN 840000
              ELSE -1 END
              OR active IS DISTINCT FROM false))
        )
    ) THEN
    RAISE EXCEPTION 'Managed-plan prices or launch/standard availability do not match the approved schedule';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.billing_products
    WHERE slug IN (
      'website-business-audit','google-analytics-4-setup','google-search-console-setup',
      'google-business-profile-setup','website-backup-monthly','website-backup-weekly',
      'website-availability-monitoring','domain-id-protection'
    ) AND active=true
  ) THEN
    RAISE EXCEPTION 'Unapproved standalone service prices must remain unavailable until reviewed';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_class
    WHERE oid = 'public.customer_profiles'::regclass AND relrowsecurity
  ) OR NOT EXISTS (
    SELECT 1 FROM pg_class
    WHERE oid = 'public.ticket_quote_revisions'::regclass AND relrowsecurity
  ) OR NOT EXISTS (
    SELECT 1 FROM pg_class
    WHERE oid = 'public.billing_subscription_provider_credentials'::regclass AND relrowsecurity
  ) THEN
    RAISE EXCEPTION 'RLS is not enabled on one or more sensitive customer/payment tables';
  END IF;

  IF has_function_privilege(
    'anon',
    'public.create_managed_plan_checkout_order(uuid,uuid,text,text,text,text,jsonb)',
    'EXECUTE'
  ) OR NOT has_function_privilege(
    'service_role',
    'public.create_managed_plan_checkout_order(uuid,uuid,text,text,text,text,jsonb)',
    'EXECUTE'
  ) THEN
    RAISE EXCEPTION 'Managed-plan checkout RPC permissions are incorrect';
  END IF;

  IF to_regclass('public.billing_domain_operation_prices') IS NULL
    OR to_regprocedure('public.admin_upsert_domain_operation_price(uuid,text,integer,numeric,numeric,numeric,text,timestamptz)') IS NULL THEN
    RAISE EXCEPTION 'Domain operation pricing table or atomic price-history function is missing';
  END IF;

  IF has_column_privilege('anon', 'public.service_instances', 'provider', 'SELECT')
    OR has_column_privilege('authenticated', 'public.service_instances', 'provider', 'SELECT')
    OR has_column_privilege('anon', 'public.billing_order_items', 'provider', 'SELECT')
    OR has_column_privilege('authenticated', 'public.billing_order_items', 'provider', 'SELECT')
    OR NOT has_column_privilege('authenticated', 'public.service_instances', 'id', 'SELECT')
    OR NOT has_column_privilege('authenticated', 'public.billing_order_items', 'id', 'SELECT') THEN
    RAISE EXCEPTION 'Supplier provider columns remain accessible or customer-safe columns lost SELECT access';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_class
    WHERE oid='public.hosting_supplier_records'::regclass AND relrowsecurity
  ) OR NOT EXISTS (
    SELECT 1 FROM pg_class
    WHERE oid='public.hosting_fulfilment_events'::regclass AND relrowsecurity
  ) OR has_table_privilege('anon', 'public.hosting_supplier_records', 'SELECT')
    OR has_table_privilege('authenticated', 'public.hosting_supplier_records', 'SELECT')
    OR NOT has_table_privilege('authenticated', 'public.hosting_fulfilment_events', 'SELECT')
    OR NOT EXISTS (
      SELECT 1 FROM pg_constraint
      WHERE conrelid='public.service_instances'::regclass
        AND conname='service_instances_fulfilment_stage_check'
        AND pg_get_constraintdef(oid) ILIKE '%failed%'
    ) THEN
    RAISE EXCEPTION 'Hosting fulfilment failure tracking or private supplier-data permissions are incorrect';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_class
    WHERE oid='public.billing_domain_operation_prices'::regclass AND relrowsecurity
  ) OR has_function_privilege(
    'anon',
    'public.admin_upsert_domain_operation_price(uuid,text,integer,numeric,numeric,numeric,text,timestamptz)',
    'EXECUTE'
  ) OR NOT has_function_privilege(
    'service_role',
    'public.admin_upsert_domain_operation_price(uuid,text,integer,numeric,numeric,numeric,text,timestamptz)',
    'EXECUTE'
  ) THEN
    RAISE EXCEPTION 'Domain operation pricing RLS or RPC permissions are incorrect';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema='public' AND table_name='service_instances' AND column_name='expires_at'
  ) OR NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema='public' AND table_name='service_instances' AND column_name='renewal_due_at'
  ) OR NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema='public' AND table_name='service_instances' AND column_name='auto_renew'
  ) THEN
    RAISE EXCEPTION 'Service expiry and renewal fields are missing';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema='public' AND table_name='billing_subscriptions'
      AND column_name='auto_renew' AND column_default LIKE '%false%'
  ) OR NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid='public.billing_subscriptions'::regclass
      AND conname='billing_subscriptions_auto_renew_requires_consent'
  ) THEN
    RAISE EXCEPTION 'Subscription auto-renew consent guard is missing';
  END IF;

  IF EXISTS (
    SELECT product_id,metadata->>'domain_operation' AS operation,
           COALESCE((metadata->>'term_years')::integer,1) AS term_years
    FROM public.billing_price_versions
    WHERE active=true AND metadata->>'domain_operation' IS NOT NULL
    GROUP BY product_id,metadata->>'domain_operation',COALESCE((metadata->>'term_years')::integer,1)
    HAVING count(*)>1
  ) THEN
    RAISE EXCEPTION 'More than one active price version exists for a domain operation and term';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.knowledge_base
    WHERE category NOT IN ('Getting Started', 'Hosting Guides', 'Domain Guides', 'Email Guides', 'Troubleshooting')
  ) THEN
    RAISE EXCEPTION 'Help Centre contains an unmapped legacy category';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema='public' AND table_name='billing_invoices' AND column_name='payment_fee_total'
  ) OR NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema='public' AND table_name='billing_invoices' AND column_name='pricing_snapshot'
  ) OR to_regprocedure('public.create_billing_checkout_order(uuid,text,text,text,text,jsonb)') IS NULL THEN
    RAISE EXCEPTION 'Checkout fee invoice fields or atomic order function are missing';
  END IF;

  IF position('CHECKOUT_TOTAL_CHANGED_RESTART' IN pg_get_functiondef('public.create_billing_checkout_order(uuid,text,text,text,text,jsonb)'::regprocedure))=0 THEN
    RAISE EXCEPTION 'Checkout idempotency does not revalidate the fee-inclusive total';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.billing_payment_fee_rules
    WHERE provider='paystack' AND currency='NGN' AND percentage_fee=7.5 AND pass_to_customer=true AND active=true
  ) OR NOT EXISTS (
    SELECT 1 FROM public.billing_payment_fee_rules
    WHERE provider='flutterwave' AND currency='NGN' AND percentage_fee=7.5 AND pass_to_customer=true AND active=true
  ) THEN
    RAISE EXCEPTION 'Approved 7.5 percent checkout fee rules are missing';
  END IF;

  SELECT count(*) INTO migration_count
  FROM supabase_migrations.schema_migrations;

  IF migration_count < 42 THEN
    RAISE EXCEPTION 'Expected at least 42 migrations after full replay; found %', migration_count;
  END IF;

  RAISE NOTICE 'HostSuite migration assertions passed: % migrations, required billing/customer-care schema, RLS and RPC permissions verified', migration_count;
END
$$;

-- Individual services catalogue and revised launch subscriptions.
-- Infrastructure prices, domain operation prices and hosting products are deliberately untouched.

UPDATE public.billing_products
SET price = CASE metadata->>'plan_key'
  WHEN 'starter_ops' THEN 120000
  WHEN 'managed_growth' THEN 216000
  ELSE price
END,
description = CASE metadata->>'plan_key'
  WHEN 'starter_ops' THEN 'Starter Ops website management — launch offer, paid once for 12 months.'
  WHEN 'managed_growth' THEN 'Managed Growth website management — launch offer, paid once for 12 months.'
  ELSE description
END,
updated_at = now()
WHERE slug IN ('starter-ops-launch-annual','managed-growth-launch-annual')
  AND metadata->>'pricing_stage' = 'launch';

-- Standard post-launch price schedule: monthly, quarterly and annual billing.
UPDATE public.billing_products
SET price = CASE
  WHEN metadata->>'plan_key'='starter_ops' AND interval='monthly' THEN 30000
  WHEN metadata->>'plan_key'='starter_ops' AND interval='quarterly' THEN 90000
  WHEN metadata->>'plan_key'='starter_ops' AND interval='yearly' THEN 360000
  WHEN metadata->>'plan_key'='managed_growth' AND interval='monthly' THEN 70000
  WHEN metadata->>'plan_key'='managed_growth' AND interval='quarterly' THEN 210000
  WHEN metadata->>'plan_key'='managed_growth' AND interval='yearly' THEN 840000
  ELSE price
END,
updated_at=now()
WHERE product_type='managed_service'
  AND billing_mode='subscription'
  AND metadata->>'pricing_stage'='standard'
  AND metadata->>'plan_key' IN ('starter_ops','managed_growth')
  AND interval IN ('monthly','quarterly','yearly');

-- Make existing one-time setup products discoverable in the individual-services catalogue.
UPDATE public.billing_products
SET metadata = metadata || jsonb_build_object(
  'catalogue_group','individual',
  'service_group','website_setup',
  'fulfilment','manual'
), updated_at = now()
WHERE slug IN (
  'email-setup-5','email-setup-10','email-setup-25',
  'wordpress-installation','wordpress-installation-configured'
);

INSERT INTO public.billing_products
  (name,slug,description,product_type,billing_mode,currency,price,interval,active,metadata)
VALUES
  ('Website & Business Audit','website-business-audit',
   'Review of your public website and business presence, with practical findings and prioritized recommendations. If you do not have a live website yet, the report focuses on business and market readiness instead.',
   'other','one_time','NGN',25000,NULL,false,
   '{"catalogue_group":"individual","service_group":"visibility","fulfilment":"manual","service_kind":"website_business_audit"}'::jsonb),
  ('Google Analytics 4 Setup','google-analytics-4-setup',
   'One-time GA4 property and web stream setup, tracking installation where platform access allows, and basic data-collection verification.',
   'other','one_time','NGN',25000,NULL,false,
   '{"catalogue_group":"individual","service_group":"visibility","fulfilment":"manual","service_kind":"ga4_setup"}'::jsonb),
  ('Google Search Console Setup','google-search-console-setup',
   'One-time Search Console property verification, sitemap submission and basic indexing configuration where supported.',
   'other','one_time','NGN',25000,NULL,false,
   '{"catalogue_group":"individual","service_group":"visibility","fulfilment":"manual","service_kind":"search_console_setup"}'::jsonb),
  ('Google Business Profile Setup','google-business-profile-setup',
   'One-time setup assistance for eligible in-person customer-contact businesses that meet Google Business Profile requirements. Google controls eligibility and verification.',
   'other','one_time','NGN',25000,NULL,false,
   '{"catalogue_group":"individual","service_group":"visibility","fulfilment":"manual","service_kind":"business_profile_setup"}'::jsonb),
  ('Monthly Website Backup','website-backup-monthly',
   'One month of website backup service with one scheduled backup during the service period. Storage and restoration limits are confirmed during setup.',
   'other','one_time','NGN',5000,NULL,false,
   '{"catalogue_group":"individual","service_group":"protection","fulfilment":"manual","service_kind":"backup_monthly","service_period":"one_month","term_months":1}'::jsonb),
  ('Weekly Website Backup','website-backup-weekly',
   'One month of website backup service with one scheduled backup each week. Storage and restoration limits are confirmed during setup.',
   'other','one_time','NGN',10000,NULL,false,
   '{"catalogue_group":"individual","service_group":"protection","fulfilment":"manual","service_kind":"backup_weekly","service_period":"one_month","term_months":1}'::jsonb),
  ('Website Availability Monitoring','website-availability-monitoring',
   'One month of website availability monitoring and issue notifications. Monitoring setup and notification coverage are confirmed during onboarding.',
   'other','one_time','NGN',5000,NULL,false,
   '{"catalogue_group":"individual","service_group":"protection","fulfilment":"uptimerobot","service_kind":"availability_monitoring","service_period":"one_month","term_months":1,"admin_note":"Keep inactive until the monthly customer price is approved and UptimeRobot credentials are configured."}'::jsonb),
  ('Domain ID Protection','domain-id-protection',
   'Annual domain registrant privacy protection, subject to registrar and domain-extension support.',
   'other','one_time','NGN',15000,NULL,false,
   '{"catalogue_group":"individual","service_group":"protection","fulfilment":"provider_unverified","service_kind":"domain_id_protection","service_period":"one_year","admin_note":"Keep inactive until registrar fulfilment is verified."}'::jsonb)
ON CONFLICT (slug) DO UPDATE SET
  name=EXCLUDED.name,
  description=EXCLUDED.description,
  product_type=EXCLUDED.product_type,
  billing_mode=EXCLUDED.billing_mode,
  currency=EXCLUDED.currency,
  price=EXCLUDED.price,
  interval=EXCLUDED.interval,
  metadata=public.billing_products.metadata || EXCLUDED.metadata,
  active=CASE
    WHEN EXCLUDED.slug IN (
      'website-business-audit','google-analytics-4-setup','google-search-console-setup',
      'google-business-profile-setup','website-backup-monthly','website-backup-weekly',
      'website-availability-monitoring','domain-id-protection'
    ) THEN false
    ELSE true
  END,
  updated_at=now();

-- Manual catalogue purchases are converted into an internal paid-setup ticket after
-- verified payment. Existing WordPress/email setup ticket behaviour is preserved.
CREATE OR REPLACE FUNCTION public.create_paid_setup_ticket(p_order_id uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  order_row public.billing_orders%ROWTYPE;
  ticket_id uuid;
  setup_details text;
  selected_domain text;
BEGIN
  SELECT * INTO order_row
  FROM public.billing_orders
  WHERE id = p_order_id AND status = 'paid'
  FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ORDER_NOT_PAID'; END IF;

  SELECT COALESCE((
    SELECT NULLIF(item.metadata->>'domain','')
    FROM public.billing_order_items item
    JOIN public.billing_products product ON product.id = item.product_id
    WHERE item.order_id = p_order_id
      AND NULLIF(item.metadata->>'domain','') IS NOT NULL
    ORDER BY CASE product.product_type WHEN 'domain' THEN 0 ELSE 1 END
    LIMIT 1
  ),'') INTO selected_domain;

  SELECT string_agg(
    product.name || E'\n' || COALESCE(
      product.metadata->>'service_kind',
      product.metadata->>'setupKind',
      item.metadata->>'serviceType',
      'setup'
    ) ||
    CASE WHEN item.metadata ? 'emailAddresses'
      THEN E'\nEmail addresses: ' || COALESCE(item.metadata->'emailAddresses','[]'::jsonb)::text
      ELSE '' END ||
    CASE WHEN item.metadata ? 'websiteUrl'
      THEN E'\nWebsite: ' || COALESCE(item.metadata->>'websiteUrl','')
      ELSE '' END ||
    CASE WHEN item.metadata ? 'businessName'
      THEN E'\nBusiness name: ' || COALESCE(item.metadata->>'businessName','')
      ELSE '' END ||
    CASE WHEN item.metadata ? 'businessLocation'
      THEN E'\nBusiness location: ' || COALESCE(item.metadata->>'businessLocation','')
      ELSE '' END,
    E'\n\n' ORDER BY product.name
  )
  INTO setup_details
  FROM public.billing_order_items item
  JOIN public.billing_products product ON product.id = item.product_id
  WHERE item.order_id = p_order_id
    AND product.billing_mode = 'one_time'
    AND (
      (product.product_type = 'managed_service'
        AND product.metadata->>'setupKind' IN ('email_setup','wordpress_install','wordpress_config'))
      OR (product.metadata->>'catalogue_group' = 'individual'
        AND product.metadata->>'fulfilment' = 'manual')
      OR item.provider = 'manual'
    );

  IF setup_details IS NULL AND NOT EXISTS (
    SELECT 1 FROM public.billing_order_items item
    WHERE item.order_id=p_order_id AND item.metadata->>'managementMode'='help'
  ) THEN
    RETURN NULL;
  END IF;

  INSERT INTO public.support_tickets
    (user_id,domain,request_type,subject,details,priority,status,ticket_type,quote_status,billing_order_id)
  VALUES
    (order_row.user_id,NULLIF(selected_domain,''),'setup',
     'Paid service request — HostSuite order ' || left(order_row.id::text,8),
     COALESCE(setup_details,'Customer requested HostSuite assistance with the services in this paid order.')
       || E'\n\nOrder: ' || order_row.id::text,
     'normal','open','paid_setup','not_quoted',p_order_id)
  ON CONFLICT (billing_order_id) WHERE ticket_type='paid_setup' AND billing_order_id IS NOT NULL
  DO NOTHING
  RETURNING id INTO ticket_id;

  IF ticket_id IS NULL THEN
    SELECT id INTO ticket_id FROM public.support_tickets
    WHERE billing_order_id=p_order_id AND ticket_type='paid_setup'
    LIMIT 1;
  END IF;
  RETURN ticket_id;
END;
$$;

REVOKE ALL ON FUNCTION public.create_paid_setup_ticket(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.create_paid_setup_ticket(uuid) TO service_role;

-- Manual catalogue orders remain in the customer-facing processing state while
-- the paid setup ticket is worked; they are not sent to provider provisioning.
ALTER TABLE public.service_instances
  DROP CONSTRAINT IF EXISTS service_instances_status_check;
ALTER TABLE public.service_instances
  ADD CONSTRAINT service_instances_status_check
  CHECK (status IN ('pending_payment','paid','provisioning','processing','active','provisioning_failed','suspended','cancelled'));

-- Track the purchased service period for monthly backup/monitoring products
-- without enabling automatic renewal.
CREATE OR REPLACE FUNCTION public.set_individual_service_expiry()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  service_period text;
  period_start timestamptz;
BEGIN
  IF NEW.service_type <> 'other' OR NEW.product_id IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT metadata->>'service_period'
  INTO service_period
  FROM public.billing_products
  WHERE id = NEW.product_id
    AND metadata->>'catalogue_group' = 'individual';

  period_start := COALESCE(NEW.paid_at, now());
  IF service_period = 'one_month' THEN
    NEW.expires_at := period_start + interval '1 month';
    NEW.renewal_due_at := NEW.expires_at;
    NEW.auto_renew := false;
    NEW.renewal_status := 'not_scheduled';
  ELSIF service_period = 'one_year' THEN
    NEW.expires_at := period_start + interval '1 year';
    NEW.renewal_due_at := NEW.expires_at;
    NEW.auto_renew := false;
    NEW.renewal_status := 'not_scheduled';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS individual_service_expiry ON public.service_instances;
CREATE TRIGGER individual_service_expiry
  BEFORE INSERT ON public.service_instances
  FOR EACH ROW
  EXECUTE FUNCTION public.set_individual_service_expiry();

REVOKE ALL ON FUNCTION public.set_individual_service_expiry() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.set_individual_service_expiry() TO service_role;

-- Store subscription descriptions and inclusions with the managed-plan products so
-- the published definition follows the admin-controlled billing catalogue.
UPDATE public.billing_products
SET metadata = metadata || jsonb_build_object(
  'tagline', CASE metadata->>'plan_key'
    WHEN 'starter_ops' THEN 'Reliable day-to-day care for one business website'
    WHEN 'managed_growth' THEN 'More active oversight for an established business website'
  END,
  'features', CASE metadata->>'plan_key'
    WHEN 'starter_ops' THEN jsonb_build_array(
      '1 managed website',
      'Up to 5 corporate email accounts, including setup',
      'Weekly website backup service, subject to hosting access and storage limits',
      'One standard migration from a compatible hosting environment at no additional migration service fee',
      'SSL certificate management where supported',
      'Basic website health checks',
      'Email and ticket support',
      'Operational website care within the agreed scope'
    )
    WHEN 'managed_growth' THEN jsonb_build_array(
      '1 managed website',
      'Up to 15 corporate email accounts where hosting supports them',
      'Daily website backup service, subject to hosting access and storage limits',
      'Migration support with eligible credit offset',
      'SSL certificate management where supported',
      'Monthly security and website health reviews',
      'Performance optimization within the agreed scope',
      'Initial Website & Business Audit',
      'Google Analytics 4 and Search Console setup',
      'Priority WhatsApp support with a target first response within two hours during published support hours'
    )
  END,
  'included_service_kinds', CASE metadata->>'plan_key'
    WHEN 'starter_ops' THEN jsonb_build_array('email_setup','backup_weekly')
    WHEN 'managed_growth' THEN jsonb_build_array(
      'email_setup','backup_daily','website_business_audit','ga4_setup',
      'search_console_setup'
    )
  END
), updated_at=now()
WHERE product_type='managed_service'
  AND billing_mode='subscription'
  AND metadata->>'plan_key' IN ('starter_ops','managed_growth');

-- Completing the paid-setup ticket completes the linked manual service instances
-- in the customer portal. Admins should resolve/close the ticket only after delivery.
CREATE OR REPLACE FUNCTION public.sync_paid_setup_ticket_service_status()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.ticket_type = 'paid_setup'
    AND NEW.billing_order_id IS NOT NULL
    AND NEW.status IN ('resolved','closed')
    AND OLD.status IS DISTINCT FROM NEW.status THEN
    UPDATE public.service_instances
    SET status = 'active',
        provider_status = 'manual_fulfilment_completed',
        provisioned_at = COALESCE(provisioned_at, now()),
        fulfilment_stage = 'completed',
        fulfilment_customer_note = 'Your purchased service request has been completed.',
        fulfilment_updated_at = now()
    WHERE order_id = NEW.billing_order_id
      AND service_type IN ('other','managed_service')
      AND status = 'processing'
      AND EXISTS (
        SELECT 1 FROM public.billing_products product
        WHERE product.id = service_instances.product_id
          AND product.metadata->>'catalogue_group' = 'individual'
          AND product.metadata->>'fulfilment' = 'manual'
      );
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS paid_setup_ticket_service_status ON public.support_tickets;
CREATE TRIGGER paid_setup_ticket_service_status
  AFTER UPDATE OF status ON public.support_tickets
  FOR EACH ROW
  EXECUTE FUNCTION public.sync_paid_setup_ticket_service_status();

REVOKE ALL ON FUNCTION public.sync_paid_setup_ticket_service_status() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.sync_paid_setup_ticket_service_status() TO service_role;

-- Preserve verified domain-price snapshots, idempotent checkout-fee validation and
-- the existing 7.5% fee rules while allowing only the existing one-time manual
-- WordPress/email setup products through the generic payment RPC.
CREATE OR REPLACE FUNCTION public.create_billing_checkout_order(
  p_user_id uuid,
  p_provider text,
  p_idempotency_key text,
  p_provider_reference text,
  p_invoice_number text,
  p_items jsonb
)
RETURNS TABLE(order_id uuid, total numeric, currency text, invoice_number text, created boolean)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  existing_order public.billing_orders%ROWTYPE;
  item jsonb;
  product public.billing_products%ROWTYPE;
  qty numeric;
  item_metadata jsonb;
  order_total numeric(14,2) := 0;
  fee_pct numeric(7,4) := 0;
  fee_fixed numeric(14,2) := 0;
  fee_cap numeric(14,2);
  fee_pass boolean := false;
  fee_amount numeric(14,2) := 0;
  final_total numeric(14,2) := 0;
  new_order_id uuid;
  fingerprint text;
  item_count integer := 0;
  domain_snapshot jsonb;
  domain_supplier_cost numeric(14,2);
  domain_markup_pct numeric(7,3);
  domain_retail_price numeric(14,2);
  domain_verified_at timestamptz;
  item_unit_price numeric(14,2);
  existing_domain_price public.billing_domain_operation_prices%ROWTYPE;
BEGIN
  IF p_user_id IS NULL OR p_provider IS NULL OR p_provider NOT IN ('paystack','flutterwave')
    OR NULLIF(trim(p_idempotency_key),'') IS NULL
    OR NULLIF(trim(p_provider_reference),'') IS NULL
    OR NULLIF(trim(p_invoice_number),'') IS NULL
    OR p_items IS NULL THEN
    RAISE EXCEPTION 'INVALID_CHECKOUT_REQUEST';
  END IF;

  IF jsonb_typeof(p_items) <> 'array' THEN RAISE EXCEPTION 'INVALID_CHECKOUT_REQUEST'; END IF;
  IF jsonb_array_length(p_items) < 1 OR jsonb_array_length(p_items) > 20 THEN RAISE EXCEPTION 'INVALID_CHECKOUT_REQUEST'; END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(p_items) AS entries(value) GROUP BY value->>'product_id' HAVING count(*) > 1) THEN
    RAISE EXCEPTION 'DUPLICATE_CHECKOUT_PRODUCT';
  END IF;

  fingerprint := md5(p_items::text);

  SELECT * INTO existing_order
  FROM public.billing_orders
  WHERE idempotency_key = p_idempotency_key
  FOR UPDATE;

  IF FOUND THEN
    IF existing_order.user_id <> p_user_id
      OR existing_order.provider <> p_provider
      OR existing_order.request_fingerprint IS DISTINCT FROM fingerprint THEN
      RAISE EXCEPTION 'IDEMPOTENCY_KEY_CONFLICT';
    END IF;
    SELECT rule.percentage_fee,rule.fixed_fee,rule.fee_cap,rule.pass_to_customer
    INTO fee_pct,fee_fixed,fee_cap,fee_pass
    FROM public.billing_payment_fee_rules AS rule
    WHERE rule.provider=p_provider AND rule.currency=existing_order.currency AND rule.active=true
      AND rule.starts_at<=now() AND (rule.ends_at IS NULL OR rule.ends_at>now())
    ORDER BY rule.starts_at DESC,rule.created_at DESC LIMIT 1;

    fee_amount := 0;
    IF COALESCE(fee_pass,false) THEN
      fee_amount := round(existing_order.subtotal * COALESCE(fee_pct,0) / 100 + COALESCE(fee_fixed,0),2);
      IF fee_cap IS NOT NULL THEN fee_amount := least(fee_amount,fee_cap); END IF;
    END IF;
    IF existing_order.payment_fee_total <> fee_amount
      OR existing_order.total <> existing_order.subtotal + fee_amount THEN
      RAISE EXCEPTION 'CHECKOUT_TOTAL_CHANGED_RESTART';
    END IF;

    RETURN QUERY
      SELECT existing_order.id, existing_order.total, existing_order.currency,
        (SELECT i.invoice_number FROM public.billing_invoices i WHERE i.order_id = existing_order.id ORDER BY i.created_at LIMIT 1),
        false;
    RETURN;
  END IF;

  FOR item IN SELECT value FROM jsonb_array_elements(p_items) AS entries(value) ORDER BY value->>'product_id' LOOP
    IF jsonb_typeof(item) IS DISTINCT FROM 'object' THEN
      RAISE EXCEPTION 'INVALID_CHECKOUT_ITEM';
    END IF;
    IF item->>'product_id' IS NULL OR item->>'quantity' IS NULL
      OR (item - 'product_id' - 'quantity' - 'metadata') <> '{}'::jsonb THEN
      RAISE EXCEPTION 'INVALID_CHECKOUT_ITEM';
    END IF;

    BEGIN
      qty := (item->>'quantity')::numeric;
    EXCEPTION WHEN others THEN
      RAISE EXCEPTION 'INVALID_CHECKOUT_QUANTITY';
    END;
    IF qty <= 0 OR qty > 100 OR qty <> trunc(qty) THEN
      RAISE EXCEPTION 'INVALID_CHECKOUT_QUANTITY';
    END IF;

    SELECT * INTO product FROM public.billing_products
    WHERE id = (item->>'product_id')::uuid AND active = true;
    IF NOT FOUND THEN RAISE EXCEPTION 'PRODUCT_NOT_FOUND'; END IF;
    IF product.product_type = 'managed_service' AND NOT (
      product.billing_mode = 'one_time'
      AND product.metadata->>'catalogue_group' = 'individual'
      AND product.metadata->>'fulfilment' = 'manual'
      AND COALESCE(product.metadata->>'setupKind','') IN ('email_setup','wordpress_install','wordpress_config')
    ) THEN
      RAISE EXCEPTION 'MANAGED_PLAN_CHECKOUT_REQUIRED';
    END IF;
    IF product.currency <> 'NGN' THEN RAISE EXCEPTION 'UNSUPPORTED_CURRENCY'; END IF;

    item_metadata := COALESCE(item->'metadata','{}'::jsonb);
    IF jsonb_typeof(item_metadata) IS DISTINCT FROM 'object' THEN
      RAISE EXCEPTION 'INVALID_PRODUCT_CONFIGURATION';
    END IF;
    IF octet_length(item_metadata::text) > 8192 THEN
      RAISE EXCEPTION 'INVALID_PRODUCT_CONFIGURATION';
    END IF;
    IF EXISTS (
      SELECT 1 FROM jsonb_object_keys(item_metadata) AS keys(key)
      WHERE key NOT IN ('domain','websiteUrl','businessName','businessLocation','requestedDomain','domainContact','emailAddresses','serviceType','managementMode','mode','domainSource','searchQuery','domainPriceSnapshot')
    ) THEN
      RAISE EXCEPTION 'INVALID_PRODUCT_CONFIGURATION';
    END IF;

    IF item_metadata ? 'managementMode' AND item_metadata->>'managementMode' NOT IN ('self','hostsuite','help') THEN
      RAISE EXCEPTION 'INVALID_MANAGEMENT_MODE';
    END IF;
    IF item_metadata ? 'mode' AND item_metadata->>'mode' NOT IN ('existing','new') THEN
      RAISE EXCEPTION 'INVALID_DOMAIN_MODE';
    END IF;
    IF product.product_type IN ('domain','hosting','email')
      AND item_metadata ? 'domainContact'
      AND jsonb_typeof(item_metadata->'domainContact') IS DISTINCT FROM 'object' THEN
      RAISE EXCEPTION 'INVALID_DOMAIN_CONTACT';
    END IF;
    IF item_metadata ? 'emailAddresses' THEN
      IF jsonb_typeof(item_metadata->'emailAddresses') IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'INVALID_EMAIL_CONFIGURATION'; END IF;
      IF jsonb_array_length(item_metadata->'emailAddresses') > 50 THEN RAISE EXCEPTION 'INVALID_EMAIL_CONFIGURATION'; END IF;
    END IF;

    IF product.product_type IN ('hosting','email')
      AND NULLIF(trim(item_metadata->>'domain'),'') IS NULL THEN
      RAISE EXCEPTION 'DOMAIN_REQUIRED';
    END IF;
    IF product.product_type = 'domain' THEN
      IF NULLIF(trim(item_metadata->>'requestedDomain'),'') IS NULL
        OR jsonb_typeof(item_metadata->'domainContact') IS DISTINCT FROM 'object' THEN
        RAISE EXCEPTION 'DOMAIN_REGISTRATION_DETAILS_REQUIRED';
      END IF;
      IF EXISTS (
        SELECT 1 FROM unnest(ARRAY['firstname','lastname','email','address1','city','state','zipcode','country','phonenumber']) AS required(key)
        WHERE jsonb_typeof(item_metadata->'domainContact'->key) IS DISTINCT FROM 'string'
          OR NULLIF(trim(item_metadata->'domainContact'->>key),'') IS NULL
      ) THEN
        RAISE EXCEPTION 'DOMAIN_REGISTRANT_DETAILS_INCOMPLETE';
      END IF;
    END IF;
    IF product.product_type = 'email' THEN
      IF jsonb_typeof(item_metadata->'emailAddresses') IS DISTINCT FROM 'array' THEN
        RAISE EXCEPTION 'EMAIL_ADDRESS_REQUIRED';
      END IF;
      IF jsonb_array_length(item_metadata->'emailAddresses') < 1 THEN
        RAISE EXCEPTION 'EMAIL_ADDRESS_REQUIRED';
      END IF;
      IF EXISTS (
        SELECT 1 FROM jsonb_array_elements(item_metadata->'emailAddresses') AS addresses(value)
        WHERE jsonb_typeof(value) IS DISTINCT FROM 'string'
          OR position('@' in (value #>> '{}')) < 2
      ) THEN
        RAISE EXCEPTION 'INVALID_EMAIL_ADDRESS';
      END IF;
    END IF;

    IF product.product_type = 'domain' THEN
      domain_snapshot := item_metadata->'domainPriceSnapshot';
      IF jsonb_typeof(domain_snapshot) IS DISTINCT FROM 'object'
        OR domain_snapshot->>'operation' IS DISTINCT FROM 'register'
        OR domain_snapshot->>'termYears' IS DISTINCT FROM '1'
        OR domain_snapshot->>'quoteStatus' IS DISTINCT FROM 'live_verified'
        OR domain_snapshot->>'currency' IS DISTINCT FROM 'NGN' THEN
        RAISE EXCEPTION 'DOMAIN_LIVE_PRICE_SNAPSHOT_REQUIRED';
      END IF;
      BEGIN
        domain_supplier_cost := (domain_snapshot->>'supplierCost')::numeric;
        domain_markup_pct := (domain_snapshot->>'markupPct')::numeric;
        domain_retail_price := (domain_snapshot->>'retailPrice')::numeric;
        domain_verified_at := now();
      EXCEPTION WHEN others THEN
        RAISE EXCEPTION 'INVALID_DOMAIN_LIVE_PRICE_SNAPSHOT';
      END;
      IF domain_supplier_cost <= 0 OR domain_markup_pct < 0 OR domain_markup_pct > 500
        OR domain_retail_price <= 0 OR domain_verified_at IS NULL THEN
        RAISE EXCEPTION 'INVALID_DOMAIN_LIVE_PRICE_SNAPSHOT';
      END IF;
      IF abs(domain_retail_price - greatest(
        round((domain_supplier_cost * (1 + domain_markup_pct / 100)) / 100) * 100,
        ceil(domain_supplier_cost / 100) * 100
      )) >= 0.01 THEN
        RAISE EXCEPTION 'INVALID_DOMAIN_RETAIL_PRICE';
      END IF;
      -- Lock the product row first so concurrent quotes for the same TLD
      -- serialize. Only create a new price-history version when the actual
      -- supplier cost or retail calculation changed.
      PERFORM 1 FROM public.billing_products WHERE id = product.id FOR UPDATE;
      SELECT * INTO existing_domain_price
      FROM public.billing_domain_operation_prices
      WHERE product_id = product.id AND operation = 'register' AND term_years = 1 AND active = true
      FOR UPDATE;
      IF FOUND
        AND existing_domain_price.quote_status = 'live_verified'
        AND existing_domain_price.supplier_cost = domain_supplier_cost
        AND existing_domain_price.markup_pct = domain_markup_pct
        AND existing_domain_price.retail_price = domain_retail_price THEN
        UPDATE public.billing_domain_operation_prices
        SET verified_at = domain_verified_at, updated_at = now()
        WHERE id = existing_domain_price.id;
        UPDATE public.billing_products
        SET price = domain_retail_price, updated_at = now()
        WHERE id = product.id;
      ELSE
        PERFORM public.admin_upsert_domain_operation_price(
          product.id, 'register', 1, domain_supplier_cost, domain_markup_pct,
          domain_retail_price, 'live_verified', domain_verified_at
        );
      END IF;
      order_total := order_total + domain_retail_price * qty;
    ELSE
      order_total := order_total + product.price * qty;
    END IF;
    item_count := item_count + 1;
  END LOOP;

  IF item_count <> jsonb_array_length(p_items) OR order_total <= 0 THEN
    RAISE EXCEPTION 'INVALID_CHECKOUT_TOTAL';
  END IF;

  SELECT rule.percentage_fee,rule.fixed_fee,rule.fee_cap,rule.pass_to_customer
  INTO fee_pct,fee_fixed,fee_cap,fee_pass
  FROM public.billing_payment_fee_rules AS rule
  WHERE rule.provider=p_provider AND rule.currency='NGN' AND rule.active=true
    AND rule.starts_at<=now() AND (rule.ends_at IS NULL OR rule.ends_at>now())
  ORDER BY rule.starts_at DESC,rule.created_at DESC
  LIMIT 1;

  IF COALESCE(fee_pass,false) THEN
    fee_amount := round(order_total * COALESCE(fee_pct,0) / 100 + COALESCE(fee_fixed,0),2);
    IF fee_cap IS NOT NULL THEN fee_amount := least(fee_amount,fee_cap); END IF;
  END IF;
  final_total := order_total + fee_amount;

  INSERT INTO public.billing_orders(
    user_id,status,currency,subtotal,total,payment_fee_total,pricing_snapshot,provider,provider_reference,
    idempotency_key,request_fingerprint,metadata
  ) VALUES (
    p_user_id,'pending','NGN',order_total,final_total,fee_amount,
    jsonb_build_object(
      'subtotal',order_total,
      'checkout_fee',jsonb_build_object('rate_pct',COALESCE(fee_pct,0),'fixed_fee',COALESCE(fee_fixed,0),'amount',fee_amount),
      'total',final_total
    ),
    p_provider,p_provider_reference,p_idempotency_key,fingerprint,
    jsonb_build_object('source','portal')
  ) ON CONFLICT (idempotency_key) DO NOTHING
  RETURNING id INTO new_order_id;

  IF new_order_id IS NULL THEN
    SELECT * INTO existing_order FROM public.billing_orders
    WHERE idempotency_key = p_idempotency_key FOR UPDATE;
    IF NOT FOUND OR existing_order.user_id <> p_user_id
      OR existing_order.provider <> p_provider
      OR existing_order.request_fingerprint IS DISTINCT FROM fingerprint THEN
      RAISE EXCEPTION 'IDEMPOTENCY_KEY_CONFLICT';
    END IF;
    RETURN QUERY
      SELECT existing_order.id, existing_order.total, existing_order.currency,
        (SELECT i.invoice_number FROM public.billing_invoices i WHERE i.order_id = existing_order.id ORDER BY i.created_at LIMIT 1),
        false;
    RETURN;
  END IF;

  FOR item IN SELECT value FROM jsonb_array_elements(p_items) AS entries(value) ORDER BY value->>'product_id' LOOP
    SELECT * INTO product FROM public.billing_products
    WHERE id = (item->>'product_id')::uuid AND active = true;
    qty := (item->>'quantity')::numeric;
    item_unit_price := product.price;
    IF product.product_type = 'domain' THEN
      item_unit_price := (item->'metadata'->'domainPriceSnapshot'->>'retailPrice')::numeric;
    END IF;
    INSERT INTO public.billing_order_items(
      order_id,product_id,product_name,quantity,unit_price,total,metadata
    ) VALUES (
      new_order_id,product.id,product.name,qty,item_unit_price,
      item_unit_price * qty,COALESCE(item->'metadata','{}'::jsonb)
    );
  END LOOP;

  INSERT INTO public.billing_invoices(
    user_id,order_id,invoice_number,status,currency,subtotal,total,payment_fee_total,pricing_snapshot
  ) VALUES (
    p_user_id,new_order_id,p_invoice_number,'open','NGN',order_total,final_total,fee_amount,
    jsonb_build_object(
      'subtotal',order_total,
      'checkout_fee',jsonb_build_object('rate_pct',COALESCE(fee_pct,0),'fixed_fee',COALESCE(fee_fixed,0),'amount',fee_amount),
      'total',final_total
    )
  );

  RETURN QUERY SELECT new_order_id,final_total,'NGN'::text,p_invoice_number,true;
END;
$$;

REVOKE ALL ON FUNCTION public.create_billing_checkout_order(uuid,text,text,text,text,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_billing_checkout_order(uuid,text,text,text,text,jsonb) TO service_role;


-- Extend the latest provider-routing implementation without changing supplier
-- selection for domain, hosting or email orders.
CREATE OR REPLACE FUNCTION public.create_service_instances_for_order(p_order_id uuid)
RETURNS SETOF public.service_instances
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  order_row public.billing_orders%ROWTYPE;
BEGIN
  SELECT * INTO order_row FROM public.billing_orders
  WHERE id = p_order_id FOR SHARE;
  IF NOT FOUND OR order_row.status <> 'paid' THEN RETURN; END IF;

  INSERT INTO public.service_instances (
    user_id, order_id, order_item_id, product_id, service_type,
    service_name, status, configuration, provider, paid_at
  )
  SELECT
    order_row.user_id, item.order_id, item.id, item.product_id,
    product.product_type, item.product_name, 'paid',
    COALESCE(item.metadata, '{}'::jsonb),
    COALESCE(item.provider,
      CASE product.product_type
        WHEN 'domain' THEN
          CASE lower(COALESCE(NULLIF(btrim(product.metadata->>'domainProvider'), ''), 'whogohost'))
            WHEN 'whogohost' THEN 'whogohost'
            WHEN 'go54' THEN 'go54'
            WHEN 'truehost' THEN 'truehost'
            WHEN 'mock' THEN 'mock'
            ELSE 'unconfigured'
          END
        WHEN 'hosting' THEN
          CASE lower(COALESCE(NULLIF(btrim(product.metadata->>'hostingProvider'), ''), 'unconfigured'))
            WHEN 'truehost' THEN 'truehost'
            WHEN 'mock' THEN 'mock'
            ELSE 'unconfigured'
          END
        WHEN 'email' THEN
          CASE lower(COALESCE(NULLIF(btrim(product.metadata->>'emailProvider'), ''), 'unconfigured'))
            WHEN 'truehost' THEN 'truehost'
            WHEN 'mock' THEN 'mock'
            ELSE 'unconfigured'
          END
        ELSE NULL
      END),
    order_row.paid_at
  FROM public.billing_order_items item
  JOIN public.billing_products product ON product.id = item.product_id
  WHERE item.order_id = p_order_id
    AND (
      product.product_type IN ('domain','hosting','email')
      OR (
        product.metadata->>'catalogue_group' = 'individual'
        AND product.metadata->>'fulfilment' = 'manual'
      )
      OR (
        product.metadata->>'catalogue_group' = 'individual'
        AND product.metadata->>'service_kind' = 'availability_monitoring'
        AND product.metadata->>'fulfilment' = 'uptimerobot'
      )
    )
    AND item.quantity = 1
    AND item.total = item.unit_price
  ON CONFLICT (order_item_id) DO NOTHING;

  RETURN QUERY SELECT * FROM public.service_instances
  WHERE order_id = p_order_id ORDER BY created_at;
END;
$$;

REVOKE ALL ON FUNCTION public.create_service_instances_for_order(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_service_instances_for_order(uuid) TO service_role;



-- Apply managed-plan CMS edits atomically so a partial admin save cannot leave
-- launch and standard price rows with mismatched public definitions.
CREATE OR REPLACE FUNCTION public.admin_update_managed_plan_catalogue(
  p_plan_key text,
  p_public_name text,
  p_tagline text,
  p_features jsonb,
  p_launch_annual numeric,
  p_standard_prices jsonb,
  p_included_service_kinds jsonb
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  plan_count integer;
  updated_count integer;
  required_interval text;
BEGIN
  IF p_plan_key NOT IN ('starter_ops','managed_growth')
    OR NULLIF(trim(p_public_name),'') IS NULL
    OR length(trim(p_public_name)) > 100
    OR p_tagline IS NULL OR length(trim(p_tagline)) > 300
    OR jsonb_typeof(p_features) IS DISTINCT FROM 'array'
    OR jsonb_array_length(p_features) < 1 OR jsonb_array_length(p_features) > 20
    OR p_launch_annual <= 0
    OR jsonb_typeof(p_standard_prices) IS DISTINCT FROM 'object'
    OR jsonb_typeof(p_included_service_kinds) IS DISTINCT FROM 'array'
    OR jsonb_array_length(p_included_service_kinds) > 7 THEN
    RAISE EXCEPTION 'INVALID_MANAGED_PLAN_CATALOGUE';
  END IF;

  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_features) AS feature(value)
    WHERE jsonb_typeof(value) IS DISTINCT FROM 'string'
      OR length(trim(value #>> '{}')) < 1
      OR length(trim(value #>> '{}')) > 180
  ) THEN
    RAISE EXCEPTION 'INVALID_MANAGED_PLAN_FEATURES';
  END IF;

  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_included_service_kinds) AS included(value)
    WHERE jsonb_typeof(value) IS DISTINCT FROM 'string'
      OR value #>> '{}' NOT IN ('email_setup','website_business_audit','ga4_setup','search_console_setup','availability_monitoring','backup_weekly','backup_daily')
  ) OR (
    SELECT count(DISTINCT value #>> '{}') FROM jsonb_array_elements(p_included_service_kinds) AS included(value)
  ) <> jsonb_array_length(p_included_service_kinds) THEN
    RAISE EXCEPTION 'INVALID_MANAGED_PLAN_ENTITLEMENTS';
  END IF;

  FOREACH required_interval IN ARRAY ARRAY['monthly','quarterly','yearly'] LOOP
    IF COALESCE(p_standard_prices->>required_interval,'') !~ '^[0-9]+$'
      OR (p_standard_prices->>required_interval)::numeric <= 0 THEN
      RAISE EXCEPTION 'INVALID_MANAGED_PLAN_PRICES';
    END IF;
  END LOOP;

  SELECT count(*) INTO plan_count
  FROM public.billing_products
  WHERE product_type='managed_service'
    AND billing_mode='subscription'
    AND metadata->>'plan_key'=p_plan_key
    AND (
      (metadata->>'pricing_stage'='launch' AND interval='yearly')
      OR (metadata->>'pricing_stage'='standard' AND interval IN ('monthly','quarterly','yearly'))
    );
  IF plan_count <> 4 THEN RAISE EXCEPTION 'MANAGED_PLAN_CATALOGUE_INCOMPLETE'; END IF;

  UPDATE public.billing_products
  SET name=trim(p_public_name),
      price=CASE
        WHEN metadata->>'pricing_stage'='launch' THEN p_launch_annual
        ELSE (p_standard_prices->>interval)::numeric
      END,
      metadata=metadata || jsonb_build_object(
        'public_name',trim(p_public_name),
        'tagline',trim(p_tagline),
        'features',p_features,
        'included_service_kinds',p_included_service_kinds
      ),
      updated_at=now()
  WHERE product_type='managed_service'
    AND billing_mode='subscription'
    AND metadata->>'plan_key'=p_plan_key
    AND (
      (metadata->>'pricing_stage'='launch' AND interval='yearly')
      OR (metadata->>'pricing_stage'='standard' AND interval IN ('monthly','quarterly','yearly'))
    );

  GET DIAGNOSTICS updated_count = ROW_COUNT;
  IF updated_count <> 4 THEN RAISE EXCEPTION 'MANAGED_PLAN_CATALOGUE_UPDATE_INCOMPLETE'; END IF;
  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_update_managed_plan_catalogue(text,text,text,jsonb,numeric,jsonb,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.admin_update_managed_plan_catalogue(text,text,text,jsonb,numeric,jsonb,jsonb) TO service_role;

-- Individual services catalogue and revised launch subscriptions.
-- Infrastructure prices, domain operation prices and hosting products are deliberately untouched.

UPDATE public.billing_products
SET price = CASE metadata->>'plan_key'
  WHEN 'starter_ops' THEN 70000
  WHEN 'managed_growth' THEN 110000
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
   'other','one_time','NGN',25000,NULL,true,
   '{"catalogue_group":"individual","service_group":"visibility","fulfilment":"manual","service_kind":"website_business_audit"}'::jsonb),
  ('Google Analytics 4 Setup','google-analytics-4-setup',
   'One-time GA4 property and web stream setup, tracking installation where platform access allows, and basic data-collection verification.',
   'other','one_time','NGN',25000,NULL,true,
   '{"catalogue_group":"individual","service_group":"visibility","fulfilment":"manual","service_kind":"ga4_setup"}'::jsonb),
  ('Google Search Console Setup','google-search-console-setup',
   'One-time Search Console property verification, sitemap submission and basic indexing configuration where supported.',
   'other','one_time','NGN',25000,NULL,true,
   '{"catalogue_group":"individual","service_group":"visibility","fulfilment":"manual","service_kind":"search_console_setup"}'::jsonb),
  ('Google Business Profile Setup','google-business-profile-setup',
   'One-time setup assistance for eligible in-person customer-contact businesses that meet Google Business Profile requirements. Google controls eligibility and verification.',
   'other','one_time','NGN',25000,NULL,true,
   '{"catalogue_group":"individual","service_group":"visibility","fulfilment":"manual","service_kind":"business_profile_setup"}'::jsonb),
  ('Monthly Website Backup','website-backup-monthly',
   'One month of website backup service with one scheduled backup during the service period. Storage and restoration limits are confirmed during setup.',
   'other','one_time','NGN',5000,NULL,true,
   '{"catalogue_group":"individual","service_group":"protection","fulfilment":"manual","service_kind":"backup_monthly","service_period":"one_month"}'::jsonb),
  ('Weekly Website Backup','website-backup-weekly',
   'One month of website backup service with one scheduled backup each week. Storage and restoration limits are confirmed during setup.',
   'other','one_time','NGN',10000,NULL,true,
   '{"catalogue_group":"individual","service_group":"protection","fulfilment":"manual","service_kind":"backup_weekly","service_period":"one_month"}'::jsonb),
  ('Website Availability Monitoring','website-availability-monitoring',
   'One month of website availability monitoring and issue notifications. Monitoring setup and notification coverage are confirmed during onboarding.',
   'other','one_time','NGN',5000,NULL,true,
   '{"catalogue_group":"individual","service_group":"protection","fulfilment":"manual","service_kind":"availability_monitoring","service_period":"one_month"}'::jsonb),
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
    WHEN EXCLUDED.slug='domain-id-protection' THEN false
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
      'setup'
    ) ||
    CASE WHEN item.metadata ? 'emailAddresses'
      THEN E'\nEmail addresses: ' || COALESCE(item.metadata->'emailAddresses','[]'::jsonb)::text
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
      'Weekly website backup service',
      'Migration from compatible hosting environments',
      'SSL certificate management where supported',
      'Basic website health checks',
      'Email and ticket support',
      'Operational website care within the agreed scope'
    )
    WHEN 'managed_growth' THEN jsonb_build_array(
      '1 managed website',
      'Up to 15 corporate email accounts where hosting supports them',
      'Daily website backup service',
      'Migration support with eligible credit offset',
      'SSL certificate management where supported',
      'Website availability monitoring',
      'Monthly security and website health reviews',
      'Performance optimization within the agreed scope',
      'Initial Website & Business Audit',
      'Google Analytics 4 and Search Console setup',
      'Priority WhatsApp support'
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
      AND status = 'processing';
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

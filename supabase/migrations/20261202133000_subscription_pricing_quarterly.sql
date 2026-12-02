-- HS-017: quarterly billing and HostSuite subscription catalogue.
-- Launch prices are annual-only and active until an administrator switches to standard pricing.

ALTER TABLE public.billing_products
  DROP CONSTRAINT IF EXISTS billing_products_interval_check;
ALTER TABLE public.billing_products
  ADD CONSTRAINT billing_products_interval_check
  CHECK (interval IS NULL OR interval IN ('monthly','quarterly','yearly'));

ALTER TABLE public.billing_subscriptions
  DROP CONSTRAINT IF EXISTS billing_subscriptions_interval_check;
ALTER TABLE public.billing_subscriptions
  ADD CONSTRAINT billing_subscriptions_interval_check
  CHECK (interval IN ('monthly','quarterly','yearly'));

ALTER TABLE public.billing_subscriptions
  ADD COLUMN IF NOT EXISTS last_order_id uuid REFERENCES public.billing_orders(id) ON DELETE SET NULL;

-- A paid order extends an existing plan-family subscription once. The order marker
-- makes webhook retries harmless, including when a customer changes billing cadence.
CREATE OR REPLACE FUNCTION public.grant_billing_order_value(p_order_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  item record;
  product public.billing_products%ROWTYPE;
  order_user uuid;
  order_metadata jsonb;
  subscription_id uuid;
  period_interval interval;
  plan_key text;
  entitlement_end timestamptz;
BEGIN
  SELECT user_id, metadata INTO order_user, order_metadata
  FROM public.billing_orders
  WHERE id = p_order_id AND status = 'paid'
  FOR UPDATE;
  IF order_user IS NULL THEN RETURN; END IF;

  FOR item IN SELECT * FROM public.billing_order_items WHERE order_id = p_order_id LOOP
    SELECT * INTO product FROM public.billing_products WHERE id = item.product_id;
    IF NOT FOUND THEN CONTINUE; END IF;

    period_interval := CASE product.interval
      WHEN 'monthly' THEN interval '1 month'
      WHEN 'quarterly' THEN interval '3 months'
      WHEN 'yearly' THEN interval '1 year'
      ELSE NULL END;
    entitlement_end := CASE
      WHEN product.billing_mode = 'subscription' THEN now() + COALESCE(period_interval, interval '1 year')
      ELSE NULL END;

    INSERT INTO public.billing_entitlements(
      user_id,product_id,order_id,quantity,remaining_quantity,starts_at,ends_at
    )
    VALUES (
      order_user,item.product_id,p_order_id,item.quantity,item.quantity,now(),entitlement_end
    )
    ON CONFLICT (order_id,product_id) DO NOTHING;

    -- Managed-care orders have a separate terms/consent-aware lifecycle.
    -- Do not also create a generic subscription row here; the verified webhook
    -- activates that managed subscription using source_order_id and consent data.
    IF product.billing_mode = 'subscription'
      AND NOT (
        product.product_type = 'managed_service'
        AND order_metadata->>'source' = 'managed_plan'
      ) THEN
      plan_key := COALESCE(product.metadata->>'plan_key', product.slug);
      PERFORM pg_advisory_xact_lock(hashtextextended(order_user::text || ':' || plan_key,0));

      SELECT s.id INTO subscription_id
      FROM public.billing_subscriptions s
      LEFT JOIN public.billing_products prior_product ON prior_product.id = s.product_id
      WHERE s.user_id = order_user
        AND s.status IN ('active','past_due','paused')
        AND COALESCE(prior_product.metadata->>'plan_key', prior_product.slug, s.product_id::text) = plan_key
      ORDER BY s.created_at
      LIMIT 1
      FOR UPDATE OF s;

      IF subscription_id IS NULL THEN
        INSERT INTO public.billing_subscriptions(
          user_id,product_id,service_name,amount,currency,interval,status,
          next_billing_at,auto_renew,last_order_id
        ) VALUES (
          order_user,product.id,product.name,product.price,product.currency,
          product.interval,'active',now()+COALESCE(period_interval,interval '1 year'),
          false,p_order_id
        );
      ELSE
        UPDATE public.billing_subscriptions
        SET product_id = product.id,
            service_name = product.name,
            amount = product.price,
            currency = product.currency,
            interval = product.interval,
            status = 'active',
            next_billing_at = GREATEST(COALESCE(next_billing_at,now()),now()) + COALESCE(period_interval,interval '1 year'),
            auto_renew = false,
            last_order_id = p_order_id,
            cancelled_at = NULL
        WHERE id = subscription_id
          AND last_order_id IS DISTINCT FROM p_order_id;
      END IF;
    END IF;
  END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION public.grant_billing_order_value(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.grant_billing_order_value(uuid) TO service_role;

INSERT INTO public.billing_products
  (name,slug,description,product_type,billing_mode,currency,price,interval,active,metadata)
VALUES
  ('Starter Ops','starter-ops-launch-annual','Starter Ops website care — launch offer, paid once for 12 months.','managed_service','subscription','NGN',60000,'yearly',true,
   '{"plan_key":"starter_ops","pricing_stage":"launch","auto_renew":false,"display_interval":"yearly"}'::jsonb),
  ('Managed Growth','managed-growth-launch-annual','Managed Growth website care — launch offer, paid once for 12 months.','managed_service','subscription','NGN',70000,'yearly',true,
   '{"plan_key":"managed_growth","pricing_stage":"launch","auto_renew":false,"display_interval":"yearly"}'::jsonb),
  ('Starter Ops','starter-ops-standard-monthly','Starter Ops website care — standard monthly billing.','managed_service','subscription','NGN',30000,'monthly',false,
   '{"plan_key":"starter_ops","pricing_stage":"standard","auto_renew":false}'::jsonb),
  ('Starter Ops','starter-ops-standard-quarterly','Starter Ops website care — standard quarterly billing.','managed_service','subscription','NGN',90000,'quarterly',false,
   '{"plan_key":"starter_ops","pricing_stage":"standard","auto_renew":false}'::jsonb),
  ('Starter Ops','starter-ops-standard-yearly','Starter Ops website care — standard annual billing.','managed_service','subscription','NGN',360000,'yearly',false,
   '{"plan_key":"starter_ops","pricing_stage":"standard","auto_renew":false}'::jsonb),
  ('Managed Growth','managed-growth-standard-monthly','Managed Growth website care — standard monthly billing.','managed_service','subscription','NGN',70000,'monthly',false,
   '{"plan_key":"managed_growth","pricing_stage":"standard","auto_renew":false}'::jsonb),
  ('Managed Growth','managed-growth-standard-quarterly','Managed Growth website care — standard quarterly billing.','managed_service','subscription','NGN',210000,'quarterly',false,
   '{"plan_key":"managed_growth","pricing_stage":"standard","auto_renew":false}'::jsonb),
  ('Managed Growth','managed-growth-standard-yearly','Managed Growth website care — standard annual billing.','managed_service','subscription','NGN',840000,'yearly',false,
   '{"plan_key":"managed_growth","pricing_stage":"standard","auto_renew":false}'::jsonb)
ON CONFLICT (slug) DO UPDATE SET
  name = EXCLUDED.name,
  description = EXCLUDED.description,
  product_type = EXCLUDED.product_type,
  billing_mode = EXCLUDED.billing_mode,
  currency = EXCLUDED.currency,
  price = EXCLUDED.price,
  interval = EXCLUDED.interval,
  active = EXCLUDED.active,
  metadata = EXCLUDED.metadata,
  updated_at = now();

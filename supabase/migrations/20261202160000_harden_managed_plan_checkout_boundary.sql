-- Enforce the dedicated managed-plan checkout at the database boundary.
-- Managed-care purchases require explicit service terms and a separate renewal-consent decision.
-- Legacy generic checkout endpoints must never create managed-plan orders.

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
  new_order_id uuid;
  fingerprint text;
  item_count integer := 0;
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
    RETURN QUERY
      SELECT existing_order.id, existing_order.total, existing_order.currency,
        (SELECT i.invoice_number FROM public.billing_invoices i WHERE i.order_id = existing_order.id ORDER BY i.created_at LIMIT 1),
        false;
    RETURN;
  END IF;

  FOR item IN SELECT value FROM jsonb_array_elements(p_items) LOOP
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
    IF product.product_type = 'managed_service' THEN RAISE EXCEPTION 'MANAGED_PLAN_CHECKOUT_REQUIRED'; END IF;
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
      WHERE key NOT IN ('domain','requestedDomain','domainContact','emailAddresses','serviceType','managementMode','mode','domainSource','searchQuery')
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

    order_total := order_total + product.price * qty;
    item_count := item_count + 1;
  END LOOP;

  IF item_count <> jsonb_array_length(p_items) OR order_total <= 0 THEN
    RAISE EXCEPTION 'INVALID_CHECKOUT_TOTAL';
  END IF;

  INSERT INTO public.billing_orders(
    user_id,status,currency,subtotal,total,provider,provider_reference,
    idempotency_key,request_fingerprint,metadata
  ) VALUES (
    p_user_id,'pending','NGN',order_total,order_total,p_provider,
    p_provider_reference,p_idempotency_key,fingerprint,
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

  FOR item IN SELECT value FROM jsonb_array_elements(p_items) LOOP
    SELECT * INTO product FROM public.billing_products
    WHERE id = (item->>'product_id')::uuid AND active = true;
    qty := (item->>'quantity')::numeric;
    INSERT INTO public.billing_order_items(
      order_id,product_id,product_name,quantity,unit_price,total,metadata
    ) VALUES (
      new_order_id,product.id,product.name,qty,product.price,
      product.price * qty,COALESCE(item->'metadata','{}'::jsonb)
    );
  END LOOP;

  INSERT INTO public.billing_invoices(
    user_id,order_id,invoice_number,status,currency,subtotal,total
  ) VALUES (
    p_user_id,new_order_id,p_invoice_number,'open','NGN',order_total,order_total
  );

  RETURN QUERY SELECT new_order_id,order_total,'NGN'::text,p_invoice_number,true;
END;
$$;

REVOKE ALL ON FUNCTION public.create_billing_checkout_order(uuid,text,text,text,text,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_billing_checkout_order(uuid,text,text,text,text,jsonb) TO service_role;

CREATE OR REPLACE FUNCTION public.create_customer_order(
  p_product_id uuid,
  p_metadata jsonb DEFAULT '{}'::jsonb
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_product public.billing_products%ROWTYPE;
  v_order_id uuid;
  v_key text := gen_random_uuid()::text;
BEGIN
  IF v_user_id IS NULL THEN RAISE EXCEPTION 'AUTH_REQUIRED'; END IF;
  SELECT * INTO v_product FROM public.billing_products
  WHERE id = p_product_id AND active = true;
  IF NOT FOUND THEN RAISE EXCEPTION 'PRODUCT_NOT_FOUND'; END IF;
  IF v_product.product_type = 'managed_service' THEN
    RAISE EXCEPTION 'MANAGED_PLAN_CHECKOUT_REQUIRED';
  END IF;

  INSERT INTO public.billing_orders (
    user_id, status, currency, subtotal, total, idempotency_key, metadata
  ) VALUES (
    v_user_id, 'pending', v_product.currency, v_product.price, v_product.price,
    v_key, jsonb_build_object('source', 'customer_portal')
  ) RETURNING id INTO v_order_id;

  INSERT INTO public.billing_order_items (
    order_id, product_id, product_name, quantity, unit_price, total, metadata
  ) VALUES (
    v_order_id, v_product.id, v_product.name, 1, v_product.price, v_product.price,
    COALESCE(p_metadata, '{}'::jsonb)
  );

  INSERT INTO public.billing_invoices (
    user_id, order_id, invoice_number, status, currency, subtotal, total
  ) VALUES (
    v_user_id, v_order_id,
    'HS-' || upper(substr(replace(v_order_id::text, '-', ''), 1, 12)),
    'open', v_product.currency, v_product.price, v_product.price
  );
  RETURN v_order_id;
END;
$$;

REVOKE ALL ON FUNCTION public.create_customer_order(uuid,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_customer_order(uuid,jsonb) TO authenticated;


-- Harden the database-side provisioning claim. A paid status on a service row
-- is not sufficient: it must still point to the same paid order and item.
CREATE OR REPLACE FUNCTION public.begin_service_provisioning(p_service_instance_id uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  next_no integer;
  provider_name text;
BEGIN
  UPDATE public.service_instances si
  SET status = 'provisioning', last_error = NULL
  FROM public.billing_orders o, public.billing_order_items oi
  WHERE si.id = p_service_instance_id
    AND si.status IN ('paid', 'provisioning_failed')
    AND o.id = si.order_id
    AND o.status = 'paid'
    AND o.user_id = si.user_id
    AND oi.id = si.order_item_id
    AND oi.order_id = o.id
    AND oi.product_id IS NOT DISTINCT FROM si.product_id
    AND EXISTS (
      SELECT 1 FROM public.billing_products p
      WHERE p.id = oi.product_id AND p.product_type = si.service_type
    )
  RETURNING COALESCE(si.provider, 'unconfigured') INTO provider_name;

  IF NOT FOUND THEN RETURN NULL; END IF;

  SELECT COALESCE(MAX(attempt_no), 0) + 1 INTO next_no
  FROM public.provisioning_attempts
  WHERE service_instance_id = p_service_instance_id;

  INSERT INTO public.provisioning_attempts(service_instance_id, attempt_no, provider, status)
  VALUES (p_service_instance_id, next_no, provider_name, 'started');

  RETURN next_no;
END;
$$;

REVOKE ALL ON FUNCTION public.begin_service_provisioning(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.begin_service_provisioning(uuid) TO service_role;

-- Only registrar/hosting-provider products become provisionable service instances.
-- Managed care and other catalogue products have their own fulfilment lifecycle.
CREATE OR REPLACE FUNCTION public.create_service_instances_for_order(p_order_id uuid)
RETURNS SETOF public.service_instances
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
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
    CASE WHEN product.product_type IN ('domain','hosting','email') THEN 'whogohost' ELSE NULL END,
    order_row.paid_at
  FROM public.billing_order_items item
  JOIN public.billing_products product ON product.id = item.product_id
  WHERE item.order_id = p_order_id
    AND product.product_type IN ('domain','hosting','email')
    AND item.quantity = 1
    AND item.total = item.unit_price
  ON CONFLICT (order_item_id) DO NOTHING;

  RETURN QUERY SELECT * FROM public.service_instances
  WHERE order_id = p_order_id ORDER BY created_at;
END;
$$;

REVOKE ALL ON FUNCTION public.create_service_instances_for_order(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_service_instances_for_order(uuid) TO service_role;

-- Preserve the corrected quarterly subscription lifecycle while validating the
-- paid order and immutable line-item snapshot before any entitlement is granted.
CREATE OR REPLACE FUNCTION public.grant_billing_order_value(p_order_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  item record;
  product public.billing_products%ROWTYPE;
  order_row public.billing_orders%ROWTYPE;
  subscription_id uuid;
  period_interval interval;
  plan_key text;
  entitlement_end timestamptz;
  item_sum numeric(14,2);
  expected_total numeric(14,2);
BEGIN
  SELECT * INTO order_row
  FROM public.billing_orders
  WHERE id = p_order_id AND status = 'paid'
  FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;

  SELECT COALESCE(round(sum(total), 2), 0) INTO item_sum
  FROM public.billing_order_items WHERE order_id = p_order_id;
  IF item_sum <= 0 OR item_sum <> order_row.subtotal THEN
    RAISE EXCEPTION 'ORDER_ITEM_SUBTOTAL_MISMATCH';
  END IF;

  expected_total := order_row.subtotal
    - COALESCE(order_row.discount_total, 0)
    - COALESCE(order_row.credit_total, 0)
    + COALESCE(order_row.tax_total, 0)
    + COALESCE(order_row.payment_fee_total, 0);
  IF round(expected_total, 2) <> round(order_row.total, 2) THEN
    RAISE EXCEPTION 'ORDER_TOTAL_MISMATCH';
  END IF;

  FOR item IN SELECT * FROM public.billing_order_items WHERE order_id = p_order_id LOOP
    SELECT * INTO product FROM public.billing_products WHERE id = item.product_id;
    IF NOT FOUND OR item.quantity < 1 OR item.quantity <> trunc(item.quantity)
      OR item.total <> round(item.unit_price * item.quantity, 2) THEN
      RAISE EXCEPTION 'ORDER_ITEM_CATALOGUE_MISMATCH';
    END IF;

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
    ) VALUES (
      order_row.user_id,item.product_id,p_order_id,item.quantity,item.quantity,now(),entitlement_end
    )
    ON CONFLICT (order_id,product_id) DO NOTHING;

    IF product.billing_mode = 'subscription'
      AND NOT (product.product_type = 'managed_service' AND order_row.metadata->>'source' = 'managed_plan') THEN
      plan_key := COALESCE(product.metadata->>'plan_key', product.slug);
      PERFORM pg_advisory_xact_lock(hashtextextended(order_row.user_id::text || ':' || plan_key,0));

      SELECT s.id INTO subscription_id
      FROM public.billing_subscriptions s
      LEFT JOIN public.billing_products prior_product ON prior_product.id = s.product_id
      WHERE s.user_id = order_row.user_id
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
          order_row.user_id,product.id,product.name,product.price,product.currency,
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

REVOKE ALL ON FUNCTION public.grant_billing_order_value(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.grant_billing_order_value(uuid) TO service_role;


-- The launch/standard catalogue switch is a single atomic admin operation.
-- Exactly one product per plan must exist in each stage before switching.
CREATE OR REPLACE FUNCTION public.set_managed_plan_pricing_stage(p_stage text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  plan_count integer;
BEGIN
  IF p_stage NOT IN ('launch','standard') THEN
    RAISE EXCEPTION 'INVALID_MANAGED_PLAN_PRICING_STAGE';
  END IF;

  SELECT count(DISTINCT metadata->>'plan_key') INTO plan_count
  FROM public.billing_products
  WHERE product_type = 'managed_service'
    AND billing_mode = 'subscription'
    AND metadata->>'pricing_stage' = p_stage
    AND metadata->>'plan_key' IN ('starter_ops','managed_growth');

  IF plan_count <> 2 THEN
    RAISE EXCEPTION 'MANAGED_PLAN_CATALOGUE_INCOMPLETE';
  END IF;

  UPDATE public.billing_products
  SET active = (metadata->>'pricing_stage' = p_stage),
      updated_at = now()
  WHERE product_type = 'managed_service'
    AND billing_mode = 'subscription'
    AND metadata->>'pricing_stage' IN ('launch','standard');
END;
$$;

REVOKE ALL ON FUNCTION public.set_managed_plan_pricing_stage(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_managed_plan_pricing_stage(text) TO service_role;


-- Make managed-plan order creation retry-safe and enforce consent in SQL as well
-- as in the route. Only pending orders with identical terms may be reused.
CREATE OR REPLACE FUNCTION public.create_managed_plan_checkout_order(
  p_user_id uuid,
  p_product_id uuid,
  p_provider text,
  p_reference text,
  p_invoice_number text,
  p_idempotency_key text,
  p_metadata jsonb
)
RETURNS TABLE(order_id uuid, invoice_number text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  product_row public.billing_products%ROWTYPE;
  existing_order public.billing_orders%ROWTYPE;
  new_order_id uuid;
  existing_invoice text;
  auto_renew boolean;
BEGIN
  IF p_user_id IS NULL OR p_provider NOT IN ('paystack','flutterwave')
    OR NULLIF(trim(p_reference),'') IS NULL
    OR NULLIF(trim(p_invoice_number),'') IS NULL
    OR NULLIF(trim(p_idempotency_key),'') IS NULL
    OR p_metadata IS NULL OR jsonb_typeof(p_metadata) <> 'object'
    OR p_metadata->>'source' IS DISTINCT FROM 'managed_plan'
    OR p_metadata->>'product_id' IS DISTINCT FROM p_product_id::text
    OR p_metadata->>'plan_key' NOT IN ('starter_ops','managed_growth')
    OR p_metadata->>'term_amount' IS NULL
    OR p_metadata->>'currency' IS NULL
    OR p_metadata->>'interval' NOT IN ('monthly','quarterly','yearly')
    OR p_metadata->>'service_terms_accepted_at' IS NULL
    OR p_metadata->>'service_terms_version' IS NULL
    OR p_metadata->>'auto_renew' IS NULL THEN
    RAISE EXCEPTION 'INVALID_MANAGED_PLAN_ORDER';
  END IF;

  auto_renew := (p_metadata->>'auto_renew')::boolean;
  IF auto_renew AND (
    p_metadata->>'renewal_consent_at' IS NULL
    OR p_metadata->>'renewal_terms_version' IS NULL
    OR p_metadata->>'provider_plan_id' IS NULL
  ) THEN
    RAISE EXCEPTION 'RECURRING_CONSENT_OR_PLAN_MISSING';
  END IF;

  SELECT * INTO product_row FROM public.billing_products
  WHERE id = p_product_id AND active = true
    AND product_type = 'managed_service'
    AND billing_mode = 'subscription'
  FOR SHARE;
  IF NOT FOUND
    OR product_row.currency IS DISTINCT FROM p_metadata->>'currency'
    OR product_row.price IS DISTINCT FROM (p_metadata->>'term_amount')::numeric
    OR product_row.interval IS DISTINCT FROM p_metadata->>'interval'
    OR product_row.metadata->>'plan_key' IS DISTINCT FROM p_metadata->>'plan_key'
    OR product_row.metadata->>'pricing_stage' NOT IN ('launch','standard')
    OR (product_row.metadata->>'pricing_stage' = 'launch' AND auto_renew) THEN
    RAISE EXCEPTION 'MANAGED_PLAN_PRICE_OR_TERMS_MISMATCH';
  END IF;

  -- Serialize identical idempotency keys before checking/inserting. The unique
  -- constraint remains the final guard, while this lock makes concurrent retries
  -- return the same pending order instead of surfacing a duplicate-key error.
  PERFORM pg_advisory_xact_lock(hashtextextended('managed-plan:' || p_idempotency_key, 0));

  SELECT * INTO existing_order FROM public.billing_orders
  WHERE idempotency_key = p_idempotency_key
  FOR UPDATE;
  IF FOUND THEN
    IF existing_order.user_id <> p_user_id
      OR existing_order.provider <> p_provider
      OR existing_order.status <> 'pending'
      OR existing_order.total <> product_row.price
      OR existing_order.currency <> product_row.currency
      OR existing_order.metadata->>'source' IS DISTINCT FROM 'managed_plan'
      OR existing_order.metadata->>'product_id' IS DISTINCT FROM p_product_id::text
      OR existing_order.metadata->>'plan_key' IS DISTINCT FROM p_metadata->>'plan_key'
      OR existing_order.metadata->>'interval' IS DISTINCT FROM p_metadata->>'interval'
      OR existing_order.metadata->>'auto_renew' IS DISTINCT FROM p_metadata->>'auto_renew'
      OR existing_order.metadata->>'service_terms_version' IS DISTINCT FROM p_metadata->>'service_terms_version'
      OR existing_order.metadata->>'renewal_terms_version' IS DISTINCT FROM p_metadata->>'renewal_terms_version'
      OR existing_order.metadata->>'provider_plan_id' IS DISTINCT FROM p_metadata->>'provider_plan_id' THEN
      RAISE EXCEPTION 'IDEMPOTENCY_KEY_CONFLICT';
    END IF;
    SELECT i.invoice_number INTO existing_invoice FROM public.billing_invoices i
    WHERE i.order_id = existing_order.id ORDER BY i.created_at LIMIT 1;
    RETURN QUERY SELECT existing_order.id, existing_invoice;
    RETURN;
  END IF;

  new_order_id := gen_random_uuid();
  INSERT INTO public.billing_orders(
    id,user_id,status,currency,subtotal,total,provider,provider_reference,idempotency_key,metadata
  ) VALUES (
    new_order_id,p_user_id,'pending',product_row.currency,product_row.price,product_row.price,
    p_provider,p_reference,p_idempotency_key,p_metadata
  );

  INSERT INTO public.billing_order_items(
    order_id,product_id,product_name,quantity,unit_price,total,metadata
  ) VALUES (
    new_order_id,product_row.id,product_row.name,1,product_row.price,product_row.price,p_metadata
  );

  INSERT INTO public.billing_invoices(
    user_id,order_id,invoice_number,status,currency,subtotal,total
  ) VALUES (
    p_user_id,new_order_id,p_invoice_number,'open',product_row.currency,product_row.price,product_row.price
  );

  RETURN QUERY SELECT new_order_id,p_invoice_number;
END;
$$;

REVOKE ALL ON FUNCTION public.create_managed_plan_checkout_order(uuid,uuid,text,text,text,text,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_managed_plan_checkout_order(uuid,uuid,text,text,text,text,jsonb) TO service_role;

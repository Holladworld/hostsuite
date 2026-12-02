-- HS-016: transactional checkout, leased webhook claims and durable fulfilment queue.
-- All functions are service-role only; application routes authenticate users before calling them.

ALTER TABLE public.billing_orders
  ADD COLUMN IF NOT EXISTS request_fingerprint text,
  ADD COLUMN IF NOT EXISTS payment_authorization_url text,
  ADD COLUMN IF NOT EXISTS payment_initialized_at timestamptz;

CREATE UNIQUE INDEX IF NOT EXISTS billing_orders_provider_reference_unique
  ON public.billing_orders(provider, provider_reference)
  WHERE provider_reference IS NOT NULL;

ALTER TABLE public.billing_webhook_events
  ADD COLUMN IF NOT EXISTS processing_until timestamptz,
  ADD COLUMN IF NOT EXISTS attempt_count integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS last_error text;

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

DROP FUNCTION IF EXISTS public.claim_billing_webhook_event(text,text,text,jsonb);
CREATE FUNCTION public.claim_billing_webhook_event(
  p_provider text, p_event_id text, p_event_type text, p_payload jsonb
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE claim_state text; existing_processed boolean;
BEGIN
  IF p_provider IS NULL OR p_provider NOT IN ('paystack','flutterwave')
    OR NULLIF(trim(p_event_id),'') IS NULL THEN
    RAISE EXCEPTION 'INVALID_WEBHOOK_EVENT';
  END IF;

  INSERT INTO public.billing_webhook_events(
    provider,event_id,event_type,signature_valid,payload,processing_until,attempt_count
  ) VALUES (
    p_provider,p_event_id,COALESCE(p_event_type,'unknown'),true,
    COALESCE(p_payload,'{}'::jsonb),now() + interval '5 minutes',1
  )
  ON CONFLICT(provider,event_id) DO UPDATE SET
    event_type = EXCLUDED.event_type,
    signature_valid = true,
    payload = EXCLUDED.payload,
    processing_until = now() + interval '5 minutes',
    attempt_count = public.billing_webhook_events.attempt_count + 1,
    last_error = NULL
  WHERE public.billing_webhook_events.processed = false
    AND (public.billing_webhook_events.processing_until IS NULL
      OR public.billing_webhook_events.processing_until < now())
  RETURNING 'claimed'::text INTO claim_state;

  IF claim_state IS NOT NULL THEN RETURN claim_state; END IF;
  SELECT processed INTO existing_processed
  FROM public.billing_webhook_events
  WHERE provider = p_provider AND event_id = p_event_id;
  IF existing_processed THEN RETURN 'processed'; END IF;
  RETURN 'busy';
END;
$$;

CREATE OR REPLACE FUNCTION public.finish_billing_webhook_event(
  p_provider text, p_event_id text, p_success boolean, p_error text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE public.billing_webhook_events
  SET processed = p_success,
      processed_at = CASE WHEN p_success THEN now() ELSE NULL END,
      processing_until = CASE WHEN p_success THEN NULL ELSE now() + interval '30 seconds' END,
      last_error = CASE WHEN p_success THEN NULL ELSE left(COALESCE(p_error,'Webhook processing failed.'),1000) END
  WHERE provider = p_provider AND event_id = p_event_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'WEBHOOK_EVENT_NOT_FOUND'; END IF;
END;
$$;

CREATE TABLE IF NOT EXISTS public.billing_fulfillment_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL UNIQUE REFERENCES public.billing_orders(id) ON DELETE RESTRICT,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','processing','completed','failed')),
  attempt_count integer NOT NULL DEFAULT 0,
  processing_until timestamptz,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz
);
CREATE INDEX IF NOT EXISTS billing_fulfillment_jobs_ready_idx
  ON public.billing_fulfillment_jobs(status,processing_until,created_at);

ALTER TABLE public.billing_fulfillment_jobs ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.prepare_billing_order_fulfillment(p_order_id uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  order_row public.billing_orders%ROWTYPE;
  job_id uuid;
BEGIN
  SELECT * INTO order_row FROM public.billing_orders
  WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND OR order_row.status <> 'paid' THEN
    RAISE EXCEPTION 'ORDER_NOT_PAID';
  END IF;

  PERFORM public.grant_billing_order_value(p_order_id);
  PERFORM public.create_service_instances_for_order(p_order_id);

  INSERT INTO public.billing_fulfillment_jobs(order_id,status)
  VALUES (p_order_id,'pending')
  ON CONFLICT(order_id) DO UPDATE SET
    status = CASE
      WHEN public.billing_fulfillment_jobs.status = 'completed' THEN 'completed'
      WHEN public.billing_fulfillment_jobs.status = 'processing'
        AND public.billing_fulfillment_jobs.processing_until > now() THEN 'processing'
      ELSE 'pending' END,
    processing_until = CASE
      WHEN public.billing_fulfillment_jobs.status = 'processing'
        AND public.billing_fulfillment_jobs.processing_until > now()
        THEN public.billing_fulfillment_jobs.processing_until
      ELSE NULL END,
    last_error = NULL,
    updated_at = now()
  RETURNING id INTO job_id;

  RETURN job_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.claim_billing_fulfillment_job(p_order_id uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE job_id uuid;
BEGIN
  UPDATE public.billing_fulfillment_jobs
  SET status='processing', attempt_count=attempt_count+1,
      processing_until=now()+interval '10 minutes',
      updated_at=now(), last_error=NULL
  WHERE order_id=p_order_id
    AND status <> 'completed'
    AND (status <> 'processing' OR processing_until IS NULL OR processing_until < now())
  RETURNING id INTO job_id;
  RETURN job_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.finish_billing_fulfillment_job(
  p_order_id uuid,p_success boolean,p_error text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE public.billing_fulfillment_jobs
  SET status=CASE WHEN p_success THEN 'completed' ELSE 'failed' END,
      completed_at=CASE WHEN p_success THEN now() ELSE NULL END,
      processing_until=NULL,
      last_error=CASE WHEN p_success THEN NULL ELSE left(COALESCE(p_error,'Fulfilment failed.'),1000) END,
      updated_at=now()
  WHERE order_id=p_order_id AND status='processing';
  IF NOT FOUND THEN RAISE EXCEPTION 'FULFILLMENT_JOB_NOT_CLAIMED'; END IF;
END;
$$;


-- Serialize subscription creation for the same customer/product across separate orders.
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
BEGIN
  SELECT user_id INTO order_user
  FROM public.billing_orders
  WHERE id = p_order_id AND status = 'paid'
  FOR UPDATE;
  IF order_user IS NULL THEN RETURN; END IF;

  FOR item IN SELECT * FROM public.billing_order_items WHERE order_id = p_order_id LOOP
    SELECT * INTO product FROM public.billing_products WHERE id = item.product_id;
    IF NOT FOUND THEN CONTINUE; END IF;

    INSERT INTO public.billing_entitlements(user_id,product_id,order_id,quantity,remaining_quantity,starts_at)
    VALUES (order_user,item.product_id,p_order_id,item.quantity,item.quantity,now())
    ON CONFLICT (order_id,product_id) DO NOTHING;

    IF product.billing_mode = 'subscription' THEN
      PERFORM pg_advisory_xact_lock(hashtextextended(order_user::text || ':' || product.id::text,0));
      IF NOT EXISTS (
        SELECT 1 FROM public.billing_subscriptions
        WHERE user_id=order_user AND product_id=product.id
          AND status IN ('active','past_due','paused')
      ) THEN
        INSERT INTO public.billing_subscriptions(
          user_id,product_id,service_name,amount,currency,interval,status,next_billing_at,auto_renew
        ) VALUES (
          order_user,product.id,product.name,product.price,product.currency,
          product.interval,'active',
          CASE WHEN product.interval='monthly' THEN now()+interval '1 month'
            ELSE now()+interval '1 year' END,true
        );
      END IF;
    END IF;
  END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION public.grant_billing_order_value(uuid) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.create_billing_checkout_order(uuid,text,text,text,text,jsonb) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.claim_billing_webhook_event(text,text,text,jsonb) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.finish_billing_webhook_event(text,text,boolean,text) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.prepare_billing_order_fulfillment(uuid) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.claim_billing_fulfillment_job(uuid) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.finish_billing_fulfillment_job(uuid,boolean,text) FROM PUBLIC,anon,authenticated;

GRANT EXECUTE ON FUNCTION public.grant_billing_order_value(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.create_billing_checkout_order(uuid,text,text,text,text,jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.claim_billing_webhook_event(text,text,text,jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.finish_billing_webhook_event(text,text,boolean,text) TO service_role;
GRANT EXECUTE ON FUNCTION public.prepare_billing_order_fulfillment(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.claim_billing_fulfillment_job(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.finish_billing_fulfillment_job(uuid,boolean,text) TO service_role;

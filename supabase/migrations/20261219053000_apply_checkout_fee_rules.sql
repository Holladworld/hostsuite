-- HostSuite checkout fee: apply the configured 7.5% customer-facing fee
-- consistently in the server-side order total and invoice snapshot.
ALTER TABLE public.billing_invoices
  ADD COLUMN IF NOT EXISTS payment_fee_total numeric(14,2) NOT NULL DEFAULT 0 CHECK (payment_fee_total >= 0),
  ADD COLUMN IF NOT EXISTS pricing_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb;

INSERT INTO public.billing_payment_fee_rules(provider,currency,percentage_fee,fixed_fee,pass_to_customer,active,starts_at,notes,metadata)
SELECT p.provider,'NGN',7.5,0,true,true,now(),
       'HostSuite customer checkout fee (7.5%)',
       jsonb_build_object('source','admin_approved_checkout_policy','fee_label','Checkout fee')
FROM (VALUES ('paystack'),('flutterwave')) AS p(provider)
WHERE NOT EXISTS (
  SELECT 1 FROM public.billing_payment_fee_rules existing
  WHERE existing.provider=p.provider AND existing.currency='NGN' AND existing.active=true
    AND existing.starts_at<=now() AND (existing.ends_at IS NULL OR existing.ends_at>now())
);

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

COMMENT ON COLUMN public.billing_orders.payment_fee_total IS 'Customer-facing checkout fee calculated server-side from the active payment fee rule.';
COMMENT ON COLUMN public.billing_invoices.payment_fee_total IS 'Customer-facing checkout fee shown separately from the service subtotal.';

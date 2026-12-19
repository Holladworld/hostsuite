-- Managed-care initial and recurring charges include the configured checkout fee.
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
  fee_pct numeric(7,4) := 0;
  fee_fixed numeric(14,2) := 0;
  fee_cap numeric(14,2);
  fee_pass boolean := false;
  fee_amount numeric(14,2) := 0;
  total_amount numeric(14,2) := 0;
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

  SELECT rule.percentage_fee,rule.fixed_fee,rule.fee_cap,rule.pass_to_customer
  INTO fee_pct,fee_fixed,fee_cap,fee_pass
  FROM public.billing_payment_fee_rules AS rule
  WHERE rule.provider=p_provider AND rule.currency=product_row.currency AND rule.active=true
    AND rule.starts_at<=now() AND (rule.ends_at IS NULL OR rule.ends_at>now())
  ORDER BY rule.starts_at DESC,rule.created_at DESC LIMIT 1;

  IF COALESCE(fee_pass,false) THEN
    fee_amount := round(product_row.price * COALESCE(fee_pct,0) / 100 + COALESCE(fee_fixed,0),2);
    IF fee_cap IS NOT NULL THEN fee_amount := least(fee_amount,fee_cap); END IF;
  END IF;
  total_amount := product_row.price + fee_amount;

  IF round(COALESCE((p_metadata->>'checkout_fee_amount')::numeric,-1),2) <> round(fee_amount,2)
    OR round(COALESCE((p_metadata->>'total_amount')::numeric,-1),2) <> round(total_amount,2) THEN
    RAISE EXCEPTION 'MANAGED_PLAN_CHECKOUT_FEE_MISMATCH';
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
      OR existing_order.total <> total_amount
      OR existing_order.payment_fee_total <> fee_amount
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
    id,user_id,status,currency,subtotal,total,payment_fee_total,pricing_snapshot,provider,provider_reference,idempotency_key,metadata
  ) VALUES (
    new_order_id,p_user_id,'pending',product_row.currency,product_row.price,total_amount,fee_amount,
    jsonb_build_object('subtotal',product_row.price,'checkout_fee',jsonb_build_object('rate_pct',COALESCE(fee_pct,0),'fixed_fee',COALESCE(fee_fixed,0),'amount',fee_amount),'total',total_amount),
    p_provider,p_reference,p_idempotency_key,p_metadata
  );

  INSERT INTO public.billing_order_items(
    order_id,product_id,product_name,quantity,unit_price,total,metadata
  ) VALUES (
    new_order_id,product_row.id,product_row.name,1,product_row.price,product_row.price,p_metadata
  );

  INSERT INTO public.billing_invoices(
    user_id,order_id,invoice_number,status,currency,subtotal,total,payment_fee_total,pricing_snapshot
  ) VALUES (
    p_user_id,new_order_id,p_invoice_number,'open',product_row.currency,product_row.price,total_amount,fee_amount,
    jsonb_build_object('subtotal',product_row.price,'checkout_fee',jsonb_build_object('rate_pct',COALESCE(fee_pct,0),'fixed_fee',COALESCE(fee_fixed,0),'amount',fee_amount),'total',total_amount)
  );

  RETURN QUERY SELECT new_order_id,p_invoice_number;
END;
$$;

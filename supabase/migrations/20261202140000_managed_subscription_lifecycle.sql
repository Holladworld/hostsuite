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

-- Create managed-plan orders, line items and invoices in one transaction.
CREATE OR REPLACE FUNCTION public.create_managed_plan_checkout_order(
 p_user_id uuid,p_product_id uuid,p_provider text,p_reference text,
 p_invoice_number text,p_idempotency_key text,p_metadata jsonb
) RETURNS TABLE(order_id uuid,invoice_number text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE product_row public.billing_products%ROWTYPE; new_order_id uuid;
BEGIN
 SELECT * INTO product_row FROM public.billing_products
 WHERE id=p_product_id AND active=true AND product_type='managed_service'
   AND billing_mode='subscription' FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'MANAGED_PLAN_UNAVAILABLE'; END IF;
 IF product_row.currency IS DISTINCT FROM p_metadata->>'currency'
   OR product_row.price IS DISTINCT FROM (p_metadata->>'term_amount')::numeric
   OR product_row.interval IS DISTINCT FROM p_metadata->>'interval'
 THEN RAISE EXCEPTION 'MANAGED_PLAN_PRICE_MISMATCH'; END IF;
 INSERT INTO public.billing_orders(user_id,status,currency,subtotal,total,provider,provider_reference,idempotency_key,metadata)
 VALUES(p_user_id,'pending',product_row.currency,product_row.price,product_row.price,p_provider,p_reference,p_idempotency_key,p_metadata)
 RETURNING id INTO new_order_id;
 INSERT INTO public.billing_order_items(order_id,product_id,product_name,quantity,unit_price,total,metadata)
 VALUES(new_order_id,product_row.id,product_row.name,1,product_row.price,product_row.price,p_metadata);
 INSERT INTO public.billing_invoices(user_id,order_id,invoice_number,status,currency,subtotal,total)
 VALUES(p_user_id,new_order_id,p_invoice_number,'open',product_row.currency,product_row.price,product_row.price);
 RETURN QUERY SELECT new_order_id,p_invoice_number;
END;
$$;
REVOKE ALL ON FUNCTION public.create_managed_plan_checkout_order(uuid,uuid,text,text,text,text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.create_managed_plan_checkout_order(uuid,uuid,text,text,text,text,jsonb) TO service_role;

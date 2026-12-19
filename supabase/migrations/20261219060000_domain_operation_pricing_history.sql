-- Domain registration, renewal and transfer prices are distinct supplier operations.
-- Retail prices are versioned independently by extension and registration term.
CREATE TABLE IF NOT EXISTS public.billing_domain_operation_prices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id uuid NOT NULL REFERENCES public.billing_products(id) ON DELETE CASCADE,
  operation text NOT NULL CHECK (operation IN ('register','renew','transfer')),
  term_years integer NOT NULL DEFAULT 1 CHECK (term_years BETWEEN 1 AND 10),
  supplier_name text NOT NULL DEFAULT 'whogohost',
  supplier_product_ref text,
  supplier_cost numeric(14,2) NOT NULL CHECK (supplier_cost >= 0),
  retail_price numeric(14,2) NOT NULL CHECK (retail_price >= 0),
  markup_pct numeric(7,3) NOT NULL DEFAULT 0 CHECK (markup_pct BETWEEN 0 AND 500),
  currency text NOT NULL DEFAULT 'NGN' CHECK (currency = 'NGN'),
  quote_status text NOT NULL DEFAULT 'admin_entered' CHECK (quote_status IN ('live_verified','admin_entered','unavailable')),
  verified_at timestamptz,
  active boolean NOT NULL DEFAULT true,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(product_id, operation, term_years)
);

CREATE INDEX IF NOT EXISTS billing_domain_operation_prices_active_idx
  ON public.billing_domain_operation_prices(product_id, operation, active, term_years);

ALTER TABLE public.billing_domain_operation_prices ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "admin_manage_domain_operation_prices" ON public.billing_domain_operation_prices;
CREATE POLICY "admin_manage_domain_operation_prices" ON public.billing_domain_operation_prices
  FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());

CREATE OR REPLACE FUNCTION public.admin_upsert_domain_operation_price(
  p_product_id uuid,
  p_operation text,
  p_term_years integer,
  p_supplier_cost numeric,
  p_markup_pct numeric,
  p_retail_price numeric,
  p_quote_status text,
  p_verified_at timestamptz DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  price_id uuid;
  product_row public.billing_products%ROWTYPE;
  now_at timestamptz := now();
BEGIN
  IF p_operation NOT IN ('register','renew','transfer')
    OR p_term_years < 1 OR p_term_years > 10
    OR p_supplier_cost < 0 OR p_markup_pct < 0 OR p_markup_pct > 500
    OR p_retail_price < 0
    OR p_quote_status NOT IN ('live_verified','admin_entered','unavailable') THEN
    RAISE EXCEPTION 'INVALID_DOMAIN_OPERATION_PRICE';
  END IF;

  SELECT * INTO product_row FROM public.billing_products
  WHERE id = p_product_id AND product_type = 'domain'
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'DOMAIN_PRODUCT_NOT_FOUND'; END IF;

  INSERT INTO public.billing_domain_operation_prices (
    product_id,operation,term_years,supplier_cost,markup_pct,retail_price,
    quote_status,verified_at,active,updated_at
  ) VALUES (
    p_product_id,p_operation,p_term_years,p_supplier_cost,p_markup_pct,p_retail_price,
    p_quote_status,p_verified_at,true,now_at
  )
  ON CONFLICT(product_id,operation,term_years) DO UPDATE SET
    supplier_cost=EXCLUDED.supplier_cost,
    markup_pct=EXCLUDED.markup_pct,
    retail_price=EXCLUDED.retail_price,
    quote_status=EXCLUDED.quote_status,
    verified_at=EXCLUDED.verified_at,
    active=true,
    updated_at=now_at
  RETURNING id INTO price_id;

  UPDATE public.billing_price_versions
  SET active=false, ends_at=now_at
  WHERE product_id=p_product_id AND active=true
    AND metadata->>'domain_operation'=p_operation
    AND COALESCE((metadata->>'term_years')::integer,1)=p_term_years;

  INSERT INTO public.billing_price_versions (
    product_id,supplier_name,supplier_product_ref,supplier_cost,direct_cost,
    retail_price,starts_at,active,notes,metadata
  ) VALUES (
    p_product_id,'whogohost',product_row.slug,p_supplier_cost,p_supplier_cost,
    p_retail_price,now_at,true,'Domain '||p_operation||' price update',
    jsonb_build_object(
      'domain_operation',p_operation,
      'term_years',p_term_years,
      'markup_pct',p_markup_pct,
      'quote_status',p_quote_status,
      'verified_at',p_verified_at
    )
  );

  IF p_operation='register' AND p_term_years=1 THEN
    UPDATE public.billing_products
    SET price=p_retail_price,
        metadata=metadata || jsonb_build_object(
          'supplier_cost',p_supplier_cost,
          'markup_pct',p_markup_pct,
          'pricing_source',p_quote_status,
          'pricing_updated_at',now_at
        ),
        updated_at=now_at
    WHERE id=p_product_id;
  END IF;

  RETURN price_id;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_upsert_domain_operation_price(uuid,text,integer,numeric,numeric,numeric,text,timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_upsert_domain_operation_price(uuid,text,integer,numeric,numeric,numeric,text,timestamptz) TO service_role;

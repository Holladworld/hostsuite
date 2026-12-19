ALTER TABLE public.billing_domain_operation_prices
  ADD COLUMN IF NOT EXISTS supplier_name text NOT NULL DEFAULT 'whogohost',
  ADD COLUMN IF NOT EXISTS supplier_product_ref text;
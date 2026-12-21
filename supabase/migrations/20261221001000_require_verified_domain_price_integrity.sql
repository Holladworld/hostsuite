-- Keep admin-entered prices intact, but prevent any row from claiming live verification
-- unless it has a positive supplier cost, positive customer price, and valid timestamp.
ALTER TABLE public.billing_domain_operation_prices
  DROP CONSTRAINT IF EXISTS billing_domain_operation_prices_live_verified_check;

ALTER TABLE public.billing_domain_operation_prices
  ADD CONSTRAINT billing_domain_operation_prices_live_verified_check
  CHECK (
    quote_status <> 'live_verified'
    OR (
      supplier_cost > 0
      AND retail_price > 0
      AND verified_at IS NOT NULL
    )
  );

COMMENT ON CONSTRAINT billing_domain_operation_prices_live_verified_check
  ON public.billing_domain_operation_prices
  IS 'A live-verified domain operation price must have positive supplier and retail amounts and a verification timestamp. Admin-entered and unavailable records remain valid without these requirements.';

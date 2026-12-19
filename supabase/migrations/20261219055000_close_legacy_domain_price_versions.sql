-- Close legacy registration price versions when the new operation-specific
-- registration version is written, and clean up the initial seed history.


UPDATE public.billing_price_versions legacy
SET active=false,ends_at=now()
WHERE legacy.active=true
  AND legacy.metadata->>'domain_operation' IS NULL
  AND EXISTS (
    SELECT 1 FROM public.billing_domain_operation_prices current_price
    WHERE current_price.product_id=legacy.product_id
      AND current_price.operation='register'
      AND current_price.term_years=1
      AND current_price.active=true
  );

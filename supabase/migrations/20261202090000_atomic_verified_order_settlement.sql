-- HS-015: make verified order settlement atomic and keep entitlement grants server-only.
-- This migration is intentionally separate from managed-plan and ticket-quote features.

CREATE OR REPLACE FUNCTION public.settle_verified_billing_order(
  p_order_id uuid,
  p_provider text,
  p_provider_reference text,
  p_amount numeric,
  p_currency text
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  order_row public.billing_orders%ROWTYPE;
BEGIN
  IF p_provider NOT IN ('paystack', 'flutterwave')
    OR NULLIF(trim(p_provider_reference), '') IS NULL
    OR p_amount IS NULL OR p_amount <= 0
    OR p_currency IS NULL THEN
    RAISE EXCEPTION 'INVALID_VERIFIED_PAYMENT';
  END IF;

  SELECT * INTO order_row
  FROM public.billing_orders
  WHERE id = p_order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'BILLING_ORDER_NOT_FOUND';
  END IF;

  IF order_row.provider IS DISTINCT FROM p_provider
    OR order_row.provider_reference IS DISTINCT FROM p_provider_reference
    OR order_row.total IS DISTINCT FROM p_amount
    OR order_row.currency IS DISTINCT FROM p_currency THEN
    RAISE EXCEPTION 'VERIFIED_PAYMENT_ORDER_MISMATCH';
  END IF;

  IF order_row.status = 'paid' THEN
    -- Repair an invoice update if a prior webhook attempt completed only part of fulfilment.
    UPDATE public.billing_invoices
    SET status = 'paid',
        paid_at = COALESCE(paid_at, order_row.paid_at, now())
    WHERE order_id = p_order_id AND status IN ('open', 'draft');
    RETURN 'already_paid';
  END IF;

  IF order_row.status <> 'pending' THEN
    RETURN 'reconciliation_required';
  END IF;

  UPDATE public.billing_orders
  SET status = 'paid',
      paid_at = COALESCE(paid_at, now())
  WHERE id = p_order_id AND status = 'pending';

  UPDATE public.billing_invoices
  SET status = 'paid',
      paid_at = COALESCE(paid_at, now())
  WHERE order_id = p_order_id AND status IN ('open', 'draft');

  RETURN 'paid';
END;
$$;

REVOKE ALL ON FUNCTION public.settle_verified_billing_order(uuid, text, text, numeric, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.settle_verified_billing_order(uuid, text, text, numeric, text) TO service_role;

REVOKE ALL ON FUNCTION public.grant_billing_order_value(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.grant_billing_order_value(uuid) TO service_role;

-- Publish a clear initial setup delivery target for both managed subscriptions.
-- The target starts only after the customer has supplied the required access,
-- content and onboarding information. It is not a guarantee for excluded or
-- separately quoted work, nor does it override third-party dependencies.
UPDATE public.billing_products
SET metadata = metadata || jsonb_build_object(
  'setup_delivery_target_days', 14,
  'setup_delivery_clock_start', 'when_required_access_content_and_onboarding_information_are_received',
  'features', COALESCE(metadata->'features', '[]'::jsonb)
    || jsonb_build_array(
      'Initial onboarding and agreed setup targeted for completion within 14 calendar days after all required access, content and onboarding information are received.'
    )
),
updated_at = now()
WHERE product_type = 'managed_service'
  AND billing_mode = 'subscription'
  AND metadata->>'plan_key' IN ('starter_ops', 'managed_growth')
  AND metadata->>'pricing_stage' IN ('launch', 'standard')
  AND NOT (COALESCE(metadata->'features', '[]'::jsonb) ? 'Initial onboarding and agreed setup targeted for completion within 14 calendar days after all required access, content and onboarding information are received.');


-- Reconcile existing active provider fee rules with the approved customer-facing
-- 7.5% checkout fee. The earlier insert-only migration left pre-existing active
-- rules unchanged when pass_to_customer was false.
UPDATE public.billing_payment_fee_rules
SET percentage_fee = 7.5,
    fixed_fee = 0,
    fee_cap = NULL,
    pass_to_customer = true,
    notes = 'HostSuite customer checkout fee (7.5%)',
    metadata = COALESCE(metadata, '{}'::jsonb)
      || jsonb_build_object('source', 'admin_approved_checkout_policy', 'fee_label', 'Checkout fee')
WHERE provider IN ('paystack', 'flutterwave')
  AND currency = 'NGN'
  AND active = true
  AND starts_at <= now()
  AND (ends_at IS NULL OR ends_at > now());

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

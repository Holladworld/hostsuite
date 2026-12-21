-- Prevent authenticated and anonymous Data API roles from reading the
-- internal supplier-routing identifier on customer-owned rows.
--
-- PostgreSQL table-level SELECT overrides a column-level REVOKE, so remove
-- table-level SELECT and re-grant it only for the non-sensitive columns.
-- Server-side provisioning continues to use service_role, which retains its
-- existing table privileges.

REVOKE SELECT ON TABLE public.service_instances FROM anon, authenticated;
GRANT SELECT (
  id,
  user_id,
  order_id,
  order_item_id,
  product_id,
  service_type,
  service_name,
  status,
  configuration,
  provider_resource_id,
  provider_status,
  control_panel_url,
  last_error,
  created_at,
  updated_at,
  paid_at,
  provisioned_at,
  suspended_at,
  cancelled_at,
  expires_at,
  renewal_due_at,
  auto_renew,
  renewal_status,
  fulfilment_stage,
  fulfilment_customer_note,
  fulfilment_updated_at
) ON TABLE public.service_instances TO anon, authenticated;

REVOKE SELECT ON TABLE public.billing_order_items FROM anon, authenticated;
GRANT SELECT (
  id,
  order_id,
  product_id,
  product_name,
  quantity,
  unit_price,
  total,
  metadata,
  price_version_id,
  discount_total,
  cost_snapshot
) ON TABLE public.billing_order_items TO anon, authenticated;

-- Keep server-side provisioning and administrative workflows fully functional.
GRANT SELECT ON TABLE public.service_instances TO service_role;
GRANT SELECT ON TABLE public.billing_order_items TO service_role;

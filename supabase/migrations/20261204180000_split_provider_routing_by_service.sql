-- Pin a provider by service category when a paid order creates service instances.
-- Existing service instances are intentionally untouched: their provider is the
-- historical owner of that resource and must not change during a routing switch.
CREATE OR REPLACE FUNCTION public.create_service_instances_for_order(p_order_id uuid)
RETURNS SETOF public.service_instances
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  order_row public.billing_orders%ROWTYPE;
BEGIN
  SELECT * INTO order_row FROM public.billing_orders
  WHERE id = p_order_id FOR SHARE;
  IF NOT FOUND OR order_row.status <> 'paid' THEN RETURN; END IF;

  INSERT INTO public.service_instances (
    user_id, order_id, order_item_id, product_id, service_type,
    service_name, status, configuration, provider, paid_at
  )
  SELECT
    order_row.user_id, item.order_id, item.id, item.product_id,
    product.product_type, item.product_name, 'paid',
    COALESCE(item.metadata, '{}'::jsonb),
    CASE product.product_type
      WHEN 'domain' THEN
        CASE lower(COALESCE(NULLIF(btrim(product.metadata->>'domainProvider'), ''), 'whogohost'))
          WHEN 'whogohost' THEN 'whogohost'
          WHEN 'go54' THEN 'go54'
          WHEN 'truehost' THEN 'truehost'
          WHEN 'mock' THEN 'mock'
          ELSE 'unconfigured'
        END
      WHEN 'hosting' THEN
        CASE lower(COALESCE(NULLIF(btrim(product.metadata->>'hostingProvider'), ''), 'unconfigured'))
          WHEN 'truehost' THEN 'truehost'
          WHEN 'mock' THEN 'mock'
          ELSE 'unconfigured'
        END
      WHEN 'email' THEN
        CASE lower(COALESCE(NULLIF(btrim(product.metadata->>'emailProvider'), ''), 'unconfigured'))
          WHEN 'truehost' THEN 'truehost'
          WHEN 'mock' THEN 'mock'
          ELSE 'unconfigured'
        END
      ELSE 'unconfigured'
    END,
    order_row.paid_at
  FROM public.billing_order_items item
  JOIN public.billing_products product ON product.id = item.product_id
  WHERE item.order_id = p_order_id
    AND product.product_type IN ('domain','hosting','email')
    AND item.quantity = 1
    AND item.total = item.unit_price
  ON CONFLICT (order_item_id) DO NOTHING;

  RETURN QUERY SELECT * FROM public.service_instances
  WHERE order_id = p_order_id ORDER BY created_at;
END;
$$;

REVOKE ALL ON FUNCTION public.create_service_instances_for_order(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_service_instances_for_order(uuid) TO service_role;

COMMENT ON FUNCTION public.create_service_instances_for_order(uuid) IS
  'Creates paid service instances and snapshots a validated provider selected independently by product category. Existing service instances are never rerouted.';

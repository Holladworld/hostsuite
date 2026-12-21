-- Paid domain-configuration setup add-ons. Prices are catalogue-backed; requests are opened only after verified settlement.
CREATE UNIQUE INDEX IF NOT EXISTS support_tickets_paid_setup_order_unique
  ON public.support_tickets (billing_order_id)
  WHERE ticket_type = 'paid_setup' AND billing_order_id IS NOT NULL;

INSERT INTO public.billing_products
  (name, slug, description, product_type, billing_mode, currency, price, active, metadata)
VALUES
  ('Email setup — up to 5 accounts', 'email-setup-5', 'One-time setup and configuration of up to 5 email accounts on your domain. Mailbox allowance is included with eligible hosting; this is the setup service only.', 'managed_service', 'one_time', 'NGN', 10000, true, '{"setupKind":"email_setup","accountLimit":5,"fulfilment":"manual"}'::jsonb),
  ('Email setup — up to 10 accounts', 'email-setup-10', 'One-time setup and configuration of up to 10 email accounts on your domain. Mailbox allowance is included with eligible hosting; this is the setup service only.', 'managed_service', 'one_time', 'NGN', 15000, true, '{"setupKind":"email_setup","accountLimit":10,"fulfilment":"manual"}'::jsonb),
  ('Email setup — up to 25 accounts', 'email-setup-25', 'One-time setup and configuration of up to 25 email accounts on your domain. Mailbox allowance is included with eligible hosting; this is the setup service only.', 'managed_service', 'one_time', 'NGN', 25000, true, '{"setupKind":"email_setup","accountLimit":25,"fulfilment":"manual"}'::jsonb),
  ('WordPress installation', 'wordpress-installation', 'One-time manual WordPress installation and initial access setup.', 'managed_service', 'one_time', 'NGN', 12000, true, '{"setupKind":"wordpress_install","fulfilment":"manual"}'::jsonb),
  ('WordPress installation + essential configuration', 'wordpress-installation-configured', 'One-time manual WordPress installation plus essential configuration and basic hardening.', 'managed_service', 'one_time', 'NGN', 20000, true, '{"setupKind":"wordpress_config","fulfilment":"manual"}'::jsonb)
ON CONFLICT (slug) DO UPDATE SET
  name = EXCLUDED.name,
  description = EXCLUDED.description,
  product_type = EXCLUDED.product_type,
  billing_mode = EXCLUDED.billing_mode,
  currency = EXCLUDED.currency,
  price = EXCLUDED.price,
  active = true,
  metadata = EXCLUDED.metadata,
  updated_at = now();

CREATE OR REPLACE FUNCTION public.create_paid_setup_ticket(p_order_id uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  order_row public.billing_orders%ROWTYPE;
  ticket_id uuid;
  setup_details text;
  selected_domain text;
BEGIN
  SELECT * INTO order_row
  FROM public.billing_orders
  WHERE id = p_order_id AND status = 'paid'
  FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ORDER_NOT_PAID'; END IF;

  SELECT COALESCE(
    (SELECT NULLIF(item.metadata->>'domain','')
     FROM public.billing_order_items item
     JOIN public.billing_products product ON product.id = item.product_id
     WHERE item.order_id = p_order_id
       AND (product.product_type IN ('domain','hosting','email')
         OR product.product_type = 'managed_service')
       AND NULLIF(item.metadata->>'domain','') IS NOT NULL
     ORDER BY CASE product.product_type WHEN 'domain' THEN 0 ELSE 1 END
     LIMIT 1),
    ''
  ) INTO selected_domain;

  SELECT string_agg(
    product.name || E'\n' || COALESCE(item.metadata->>'setupKind','setup') ||
    CASE WHEN item.metadata ? 'emailAddresses'
      THEN E'\nEmail addresses: ' || COALESCE(item.metadata->'emailAddresses','[]'::jsonb)::text
      ELSE '' END,
    E'\n\n' ORDER BY product.name
  )
  INTO setup_details
  FROM public.billing_order_items item
  JOIN public.billing_products product ON product.id = item.product_id
  WHERE item.order_id = p_order_id
    AND product.product_type = 'managed_service'
    AND product.billing_mode = 'one_time'
    AND product.metadata->>'setupKind' IN ('email_setup','wordpress_install','wordpress_config');

  IF setup_details IS NULL AND NOT EXISTS (
    SELECT 1 FROM public.billing_order_items item
    WHERE item.order_id = p_order_id AND item.metadata->>'managementMode' = 'help'
  ) THEN
    RETURN NULL;
  END IF;

  INSERT INTO public.support_tickets
    (user_id, domain, request_type, subject, details, priority, status, ticket_type, quote_status, billing_order_id)
  VALUES
    (order_row.user_id, NULLIF(selected_domain,''), 'setup',
     'Paid setup request — HostSuite order ' || left(order_row.id::text,8),
     COALESCE(setup_details,'Customer requested HostSuite assistance with the services in this paid order.')
       || E'\n\nOrder: ' || order_row.id::text
       || E'\nAssistance requested: ' ||
          CASE WHEN EXISTS (SELECT 1 FROM public.billing_order_items item
            WHERE item.order_id=p_order_id AND item.metadata->>'managementMode'='help')
          THEN 'Yes' ELSE 'No' END,
     'normal', 'open', 'paid_setup', 'not_quoted', p_order_id)
  ON CONFLICT (billing_order_id) WHERE ticket_type = 'paid_setup' AND billing_order_id IS NOT NULL
  DO NOTHING
  RETURNING id INTO ticket_id;

  IF ticket_id IS NULL THEN
    SELECT id INTO ticket_id FROM public.support_tickets
    WHERE billing_order_id = p_order_id AND ticket_type = 'paid_setup'
    LIMIT 1;
  END IF;
  RETURN ticket_id;
END;
$$;

REVOKE ALL ON FUNCTION public.create_paid_setup_ticket(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_paid_setup_ticket(uuid) TO service_role;

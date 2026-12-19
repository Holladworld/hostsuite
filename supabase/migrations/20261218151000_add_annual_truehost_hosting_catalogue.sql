-- Verified annual Truehost hosting catalogue entries.
-- Monthly subscription checkout is intentionally not activated here: the
-- current public purchase endpoint only supports one-time billing.
insert into public.billing_products
  (name,slug,description,product_type,billing_mode,currency,price,interval,active,metadata)
values
  ('Premium Webhosting','hosting-premium-annual','1GB web storage, 10GB monthly bandwidth, 5 FTP accounts, 5 email accounts, 5 databases, 5 subdomains and no addon domains. Billed annually.', 'hosting','one_time','NGN',30000,null,true,
   jsonb_build_object('hostingProvider','truehost','providerPlans',jsonb_build_object('truehost','Premium Webhosting'),'term_months',12,'package_key','premium')),
  ('Pro Webhosting','hosting-pro-annual','2GB web storage, 20GB monthly bandwidth, 10 FTP accounts, 10 email accounts, 10 databases, 10 subdomains and 1 addon domain. Billed annually.', 'hosting','one_time','NGN',42000,null,true,
   jsonb_build_object('hostingProvider','truehost','providerPlans',jsonb_build_object('truehost','Pro Webhosting'),'term_months',12,'package_key','pro')),
  ('Deluxe Webhosting','hosting-deluxe-annual','5GB web storage, 50GB monthly bandwidth, 25 FTP accounts, 25 email accounts, 25 databases, 25 subdomains and 1 addon domain. Billed annually.', 'hosting','one_time','NGN',54000,null,true,
   jsonb_build_object('hostingProvider','truehost','providerPlans',jsonb_build_object('truehost','Deluxe Webhosting'),'term_months',12,'package_key','deluxe'))
on conflict (slug) do update set
  name=excluded.name,description=excluded.description,product_type=excluded.product_type,
  billing_mode=excluded.billing_mode,currency=excluded.currency,price=excluded.price,
  interval=excluded.interval,active=excluded.active,metadata=excluded.metadata,updated_at=now();

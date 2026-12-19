-- Domain and hosting launch catalogue pricing.
-- Supplier costs and markup rules are kept server-side; customer-facing prices
-- are stored in billing_products and versioned in billing_price_versions.

insert into public.billing_products
  (name, slug, description, product_type, billing_mode, currency, price, interval, active, metadata)
values
  (' .com Domain Registration', 'domain-com-registration-1y', 'One-year .com domain registration.', 'domain', 'one_time', 'NGN', 16000, null, true,
   jsonb_build_object('provider','whogohost','tld','.com','term_years',1,'supplier_cost',14999,'markup_pct',6.6738,'pricing_source','verified_provider_baseline')),
  ('.ng Domain Registration', 'domain-ng-registration-1y', 'One-year .ng domain registration.', 'domain', 'one_time', 'NGN', 12000, null, true,
   jsonb_build_object('provider','whogohost','tld','.ng','term_years',1,'supplier_cost',9200,'markup_pct',30.4348,'pricing_source','verified_provider_baseline')),
  ('.com.ng Domain Registration', 'domain-com-ng-registration-1y', 'One-year .com.ng domain registration.', 'domain', 'one_time', 'NGN', 5400, null, true,
   jsonb_build_object('provider','whogohost','tld','.com.ng','term_years',1,'supplier_cost',3000,'markup_pct',80,'pricing_source','verified_provider_baseline'))
on conflict (slug) do update set
  name=excluded.name, description=excluded.description, product_type=excluded.product_type,
  billing_mode=excluded.billing_mode, currency=excluded.currency, price=excluded.price,
  interval=excluded.interval, active=excluded.active, metadata=excluded.metadata, updated_at=now();

insert into public.billing_price_versions
  (product_id,supplier_name,supplier_product_ref,supplier_cost,supplier_currency,direct_cost,retail_price,target_margin_pct,minimum_margin_pct,active,notes,metadata)
select p.id, 'WhoGoHost', p.metadata->>'tld', (p.metadata->>'supplier_cost')::numeric, 'NGN',
       (p.metadata->>'supplier_cost')::numeric, p.price,
       round((1 - ((p.metadata->>'supplier_cost')::numeric / nullif(p.price,0))) * 100, 3),
       0, true, 'Initial provider-listed baseline; refresh against supplier before checkout.',
       jsonb_build_object('markup_pct', (p.metadata->>'markup_pct')::numeric, 'term_years', 1)
from public.billing_products p
where p.slug in ('domain-com-registration-1y','domain-ng-registration-1y','domain-com-ng-registration-1y')
and not exists (
  select 1 from public.billing_price_versions v
  where v.product_id=p.id and v.active=true and v.metadata->>'seed_version'='domain-launch-2026-12'
);

update public.billing_price_versions
set metadata = metadata || jsonb_build_object('seed_version','domain-launch-2026-12')
where product_id in (select id from public.billing_products where slug in ('domain-com-registration-1y','domain-ng-registration-1y','domain-com-ng-registration-1y'))
and active=true and metadata->>'seed_version' is null;

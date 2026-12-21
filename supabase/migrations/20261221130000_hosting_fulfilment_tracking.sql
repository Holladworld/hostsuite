-- Provider-independent hosting fulfilment tracking.
-- Supplier purchasing data is private to the server/service role. Customers only
-- receive the safe stage and customer-facing progress note on their service row.

ALTER TABLE public.service_instances
  ADD COLUMN IF NOT EXISTS fulfilment_stage text NOT NULL DEFAULT 'awaiting_purchase',
  ADD COLUMN IF NOT EXISTS fulfilment_customer_note text,
  ADD COLUMN IF NOT EXISTS fulfilment_updated_at timestamptz;

ALTER TABLE public.service_instances
  DROP CONSTRAINT IF EXISTS service_instances_fulfilment_stage_check;

ALTER TABLE public.service_instances
  ADD CONSTRAINT service_instances_fulfilment_stage_check
  CHECK (fulfilment_stage IN (
    'awaiting_purchase',
    'purchased',
    'configuring',
    'connected',
    'completed',
    'failed'
  ));

CREATE TABLE IF NOT EXISTS public.hosting_supplier_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  service_instance_id uuid NOT NULL UNIQUE
    REFERENCES public.service_instances(id) ON DELETE CASCADE,
  supplier_name text NOT NULL,
  supplier_account_reference text,
  purchase_cost numeric(14,2),
  purchase_currency text NOT NULL DEFAULT 'NGN',
  renewal_cost numeric(14,2),
  renewal_currency text NOT NULL DEFAULT 'NGN',
  purchased_at timestamptz,
  internal_notes text,
  internal_failure_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hosting_supplier_records_purchase_cost_nonnegative
    CHECK (purchase_cost IS NULL OR purchase_cost >= 0),
  CONSTRAINT hosting_supplier_records_renewal_cost_nonnegative
    CHECK (renewal_cost IS NULL OR renewal_cost >= 0),
  CONSTRAINT hosting_supplier_records_purchase_currency
    CHECK (purchase_currency ~ '^[A-Z]{3}$'),
  CONSTRAINT hosting_supplier_records_renewal_currency
    CHECK (renewal_currency ~ '^[A-Z]{3}$')
);

CREATE INDEX IF NOT EXISTS hosting_supplier_records_updated_idx
  ON public.hosting_supplier_records(updated_at DESC);

ALTER TABLE public.hosting_supplier_records ENABLE ROW LEVEL SECURITY;

-- No anon/authenticated policies or grants: only server-side service-role
-- operations may read or write supplier identities and purchasing details.
REVOKE ALL ON TABLE public.hosting_supplier_records FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.hosting_supplier_records TO service_role;

CREATE OR REPLACE FUNCTION public.touch_hosting_supplier_record_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS hosting_supplier_records_updated_at
  ON public.hosting_supplier_records;

CREATE TRIGGER hosting_supplier_records_updated_at
  BEFORE UPDATE ON public.hosting_supplier_records
  FOR EACH ROW EXECUTE FUNCTION public.touch_hosting_supplier_record_updated_at();

REVOKE ALL ON FUNCTION public.touch_hosting_supplier_record_updated_at() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.touch_hosting_supplier_record_updated_at() TO service_role;

COMMENT ON TABLE public.hosting_supplier_records IS
  'Private supplier purchasing and account references for HostSuite hosting fulfilment. Never expose through customer APIs.';
COMMENT ON COLUMN public.service_instances.fulfilment_customer_note IS
  'Safe customer-facing progress message only. Do not store supplier names, costs, account references, credentials or internal notes here.';

-- Append-only customer-visible setup history. Supplier costs and internal notes
-- are deliberately kept in the separate private supplier table above.
CREATE TABLE IF NOT EXISTS public.hosting_fulfilment_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  service_instance_id uuid NOT NULL
    REFERENCES public.service_instances(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  stage text NOT NULL CHECK (stage IN (
    'awaiting_purchase', 'purchased', 'configuring', 'connected', 'completed', 'failed'
  )),
  message text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS hosting_fulfilment_events_service_created_idx
  ON public.hosting_fulfilment_events(service_instance_id, created_at DESC);

ALTER TABLE public.hosting_fulfilment_events ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.hosting_fulfilment_events FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.hosting_fulfilment_events TO authenticated;
GRANT ALL ON TABLE public.hosting_fulfilment_events TO service_role;

DROP POLICY IF EXISTS hosting_fulfilment_events_customer_read
  ON public.hosting_fulfilment_events;
CREATE POLICY hosting_fulfilment_events_customer_read
  ON public.hosting_fulfilment_events
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.service_instances service
      WHERE service.id = hosting_fulfilment_events.service_instance_id
        AND service.user_id = (SELECT auth.uid())
        AND hosting_fulfilment_events.user_id = (SELECT auth.uid())
        AND service.service_type = 'hosting'
    )
  );

COMMENT ON TABLE public.hosting_fulfilment_events IS
  'Append-only, customer-safe hosting setup timeline. Internal supplier and purchasing data is stored separately.';

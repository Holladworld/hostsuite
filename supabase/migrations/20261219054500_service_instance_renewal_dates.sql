ALTER TABLE public.service_instances
  ADD COLUMN IF NOT EXISTS expires_at timestamptz,
  ADD COLUMN IF NOT EXISTS renewal_due_at timestamptz,
  ADD COLUMN IF NOT EXISTS auto_renew boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS renewal_status text NOT NULL DEFAULT 'not_scheduled';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid='public.service_instances'::regclass
      AND conname='service_instances_renewal_status_check'
  ) THEN
    ALTER TABLE public.service_instances
      ADD CONSTRAINT service_instances_renewal_status_check
      CHECK (renewal_status IN ('not_scheduled','scheduled','due','processing','failed','renewed'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS service_instances_renewal_due_idx
  ON public.service_instances(user_id,renewal_due_at)
  WHERE renewal_due_at IS NOT NULL AND status NOT IN ('cancelled','terminated');

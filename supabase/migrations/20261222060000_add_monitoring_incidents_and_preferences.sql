-- Durable monitoring incident history and per-service notification preferences.
-- Provider events are written only by the server-side service role; customers use
-- authenticated HostSuite API routes which enforce service-instance ownership.

CREATE TABLE IF NOT EXISTS public.monitoring_incidents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  service_instance_id uuid NOT NULL REFERENCES public.service_instances(id) ON DELETE CASCADE,
  provider text NOT NULL,
  provider_event_id text NOT NULL,
  monitor_id text NOT NULL,
  event_type text NOT NULL CHECK (event_type IN ('down','up')),
  event_status text NOT NULL,
  message text,
  occurred_at timestamptz NOT NULL,
  duration_seconds integer CHECK (duration_seconds IS NULL OR duration_seconds >= 0),
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT monitoring_incidents_provider_event_unique UNIQUE (provider, provider_event_id)
);

CREATE INDEX IF NOT EXISTS monitoring_incidents_service_time_idx
  ON public.monitoring_incidents (service_instance_id, occurred_at DESC);

CREATE TABLE IF NOT EXISTS public.monitoring_notification_preferences (
  service_instance_id uuid PRIMARY KEY REFERENCES public.service_instances(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  email_enabled boolean NOT NULL DEFAULT true,
  dashboard_enabled boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS monitoring_notification_preferences_user_idx
  ON public.monitoring_notification_preferences (user_id);

ALTER TABLE public.monitoring_incidents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.monitoring_notification_preferences ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.monitoring_incidents FROM anon, authenticated;
REVOKE ALL ON public.monitoring_notification_preferences FROM anon, authenticated;
GRANT ALL ON public.monitoring_incidents TO service_role;
GRANT ALL ON public.monitoring_notification_preferences TO service_role;

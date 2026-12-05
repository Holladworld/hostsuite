-- Separate the business address from the address HostSuite can use to reach the customer.
-- Keep the legacy email column populated with the contact address for older admin views.
ALTER TABLE public.leads
  ADD COLUMN IF NOT EXISTS business_email text,
  ADD COLUMN IF NOT EXISTS contact_email text;

UPDATE public.leads
SET contact_email = COALESCE(NULLIF(contact_email, ''), NULLIF(email, '')),
    business_email = COALESCE(NULLIF(business_email, ''), NULLIF(email, ''))
WHERE contact_email IS NULL OR business_email IS NULL;

COMMENT ON COLUMN public.leads.business_email IS
  'Email address associated with the customer business or website; not assumed to be reachable.';
COMMENT ON COLUMN public.leads.contact_email IS
  'Email address the customer says HostSuite can use for diagnostic feedback and service communication.';

-- Move the existing public knowledge base into the five HostSuite Help Centre categories.
-- This is a data-preserving text update; article content, slugs and publication state remain unchanged.
UPDATE public.knowledge_base
SET category = CASE category
  WHEN 'Email & Deliverability' THEN 'Email Guides'
  WHEN 'Access & Recovery' THEN 'Troubleshooting'
  WHEN 'Uptime & Performance' THEN 'Hosting Guides'
  WHEN 'Billing & SLAs' THEN 'Getting Started'
  ELSE category
END
WHERE category IN ('Email & Deliverability', 'Access & Recovery', 'Uptime & Performance', 'Billing & SLAs');

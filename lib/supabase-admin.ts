import { createClient } from '@supabase/supabase-js';

/** Server-only Supabase client. Never import this module into client components. */
export function createAdminSupabaseClient() {
  // Support Supabase's current environment-variable names while preserving
  // compatibility with existing Cloudflare deployments.
  const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
  const secretKey =
    process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!url || !secretKey) {
    throw new Error('Supabase server credentials are not configured.');
  }

  return createClient(url, secretKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}

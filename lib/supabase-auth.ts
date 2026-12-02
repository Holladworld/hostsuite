import { createClient, type SupabaseClient, type User } from '@supabase/supabase-js';
import { ADMIN_EMAIL } from '@/lib/constants';

export function extractBearerToken(request: Request): string | null {
  const authorization = request.headers.get('authorization');
  if (!authorization) return null;
  const match = authorization.match(/^Bearer\s+(.+)$/i);
  const token = match?.[1]?.trim();
  return token ? token : null;
}

export async function getVerifiedUser(request: Request): Promise<{
  user: User;
  client: SupabaseClient;
} | null> {
  const accessToken = extractBearerToken(request);
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabasePublishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  if (!accessToken || !supabaseUrl || !supabasePublishableKey) return null;

  const client = createClient(supabaseUrl, supabasePublishableKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
    global: {
      headers: { Authorization: `Bearer ${accessToken}` },
    },
  });

  const { data, error } = await client.auth.getUser(accessToken);
  if (error || !data.user) return null;

  return { user: data.user, client };
}


export async function getVerifiedAdmin(request: Request): Promise<User | null> {
  const authenticated = await getVerifiedUser(request);
  const email = authenticated?.user.email?.toLowerCase();
  if (!authenticated || !email || email !== ADMIN_EMAIL.toLowerCase()) return null;
  return authenticated.user;
}

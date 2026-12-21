'use client';

import { createBrowserClient } from '@supabase/ssr';
import type { Session, SupabaseClient } from '@supabase/supabase-js';
import { useEffect, useState, useCallback } from 'react';
import { customerMessages } from '@/lib/customer-messages';

let supabaseInstance: SupabaseClient | null = null;

export function resolveSupabaseBrowserConfig(
  supabaseUrl: string | undefined,
  publishableKey: string | undefined,
  legacyAnonKey: string | undefined,
) {
  return {
    url: supabaseUrl || null,
    key: publishableKey || legacyAnonKey || null,
  };
}

function getSupabaseClient(): SupabaseClient {
  if (supabaseInstance) return supabaseInstance;

  // Keep these as direct process.env references so Next.js embeds the public
  // values in the browser bundle at build time.
  const config = resolveSupabaseBrowserConfig(
    process.env.NEXT_PUBLIC_SUPABASE_URL,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
  );

  if (!config.url || !config.key) {
    throw new Error(
      'Supabase browser configuration is missing. Check the Cloudflare build variables NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY (or the legacy NEXT_PUBLIC_SUPABASE_ANON_KEY). No secret key is required in the browser.',
    );
  }

  supabaseInstance = createBrowserClient(config.url, config.key);
  return supabaseInstance;
}

// Defer browser client creation until an actual browser-side operation needs it.
export const supabase = new Proxy({} as SupabaseClient, {
  get(_target, property) {
    const client = getSupabaseClient();
    const value = Reflect.get(client, property, client);
    return typeof value === 'function' ? value.bind(client) : value;
  },
});

export type AuthUser = {
  id: string;
  email: string;
};

export function useAuth() {
  const [session, setSession] = useState<Session | null>(null);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [authError, setAuthError] = useState<string | null>(null);

  useEffect(() => {
    let mounted = true;
    let client: SupabaseClient;

    try {
      client = getSupabaseClient();
    } catch (error) {
      const message = customerMessages.accountConnectionFailed;
      console.error('[HostSuite] Supabase browser client initialization failed:', error);
      if (mounted) {
        setAuthError(message);
        setLoading(false);
      }
      return () => {
        mounted = false;
      };
    }

    const { data: sub } = client.auth.onAuthStateChange((_event, nextSession) => {
      if (!mounted) return;
      setAuthError(null);
      setSession(nextSession);
      setUser(
        nextSession?.user
          ? { id: nextSession.user.id, email: nextSession.user.email ?? '' }
          : null,
      );
      setLoading(false);
    });

    client.auth.getSession().then(({ data, error }) => {
      if (!mounted) return;
      if (error) {
        setSession(null);
        setUser(null);
        console.error('[HostSuite] Session restore failed:', error);
        setAuthError(customerMessages.accountConnectionFailed);
      } else {
        setAuthError(null);
        setSession(data.session);
        setUser(
          data.session?.user
            ? { id: data.session.user.id, email: data.session.user.email ?? '' }
            : null,
        );
      }
      setLoading(false);
    }).catch((error) => {
      console.error('[HostSuite] Session restore failed:', error);
      if (!mounted) return;
      setSession(null);
      setUser(null);
      setAuthError(customerMessages.accountConnectionFailed);
      setLoading(false);
    });

    return () => {
      mounted = false;
      sub.subscription.unsubscribe();
    };
  }, []);

  const signIn = useCallback(async (email: string, password: string) => {
    const { data, error } = await getSupabaseClient().auth.signInWithPassword({ email, password });
    if (error) throw error;
    return data;
  }, []);

  const signUp = useCallback(async (email: string, password: string) => {
    const { data, error } = await getSupabaseClient().auth.signUp({ email, password });
    if (error) throw error;
    return data;
  }, []);

  const signOut = useCallback(async () => {
    const { error } = await getSupabaseClient().auth.signOut();
    if (error) throw error;
    setSession(null);
    setUser(null);
  }, []);

  return { session, user, loading, authError, signIn, signUp, signOut };
}

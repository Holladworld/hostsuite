import { NextResponse } from 'next/server';
import { createServerSupabaseClient } from '@/lib/supabase-server';

export async function GET(request: Request) {
  const url = new URL(request.url);
  const code = url.searchParams.get('code');
  const requestedNext = url.searchParams.get('next');
  const nextPath = requestedNext && requestedNext.startsWith('/') && !requestedNext.startsWith('//')
    ? requestedNext
    : '/portal/dashboard';

  if (!code) {
    return NextResponse.redirect(new URL('/portal?error=auth_callback', url.origin));
  }

  const supabase = await createServerSupabaseClient();
  const { error } = await supabase.auth.exchangeCodeForSession(code);
  if (error) {
    console.error('[HostSuite] Auth callback exchange failed:', error.code || 'AUTH_CALLBACK_ERROR');
    return NextResponse.redirect(new URL('/portal?error=auth_callback', url.origin));
  }

  return NextResponse.redirect(new URL(nextPath, url.origin));
}

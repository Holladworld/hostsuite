import { NextResponse } from 'next/server';
import { verifyAdmin } from '@/lib/supabase-server';
import { createAdminSupabaseClient } from '@/lib/supabase-admin';

export const dynamic = 'force-dynamic';

export async function GET() {
  if (!(await verifyAdmin())) return NextResponse.json({ error: 'Admin only.' }, { status: 403 });

  try {
    const admin = createAdminSupabaseClient();
    const { data, error } = await admin.from('service_instances')
      .select('id,order_id,user_id,service_type,service_name,status,provider,provider_resource_id,last_error,created_at,updated_at')
      .order('updated_at', { ascending: false })
      .limit(200);
    if (error) throw error;

    return NextResponse.json({ services: data ?? [] }, {
      headers: { 'Cache-Control': 'no-store' },
    });
  } catch (error) {
    console.error('Admin service operations could not load:', error);
    return NextResponse.json({ error: 'Unable to load service operations.' }, { status: 500 });
  }
}

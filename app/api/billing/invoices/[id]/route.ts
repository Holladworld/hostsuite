import { NextResponse } from 'next/server';
import { getVerifiedUser } from '@/lib/supabase-auth';
import { getCustomerInvoice } from '@/lib/billing/customer-invoice';

export const dynamic = 'force-dynamic';

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const authenticated = await getVerifiedUser(request);
    const user = authenticated?.user;
    if (!user) return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });
    const { id } = await context.params;
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) {
      return NextResponse.json({ error: 'Invoice not found.' }, { status: 404 });
    }
    const invoice = await getCustomerInvoice(id, user);
    if (!invoice) return NextResponse.json({ error: 'Invoice not found.' }, { status: 404 });
    return NextResponse.json(invoice, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    console.error('[HostSuite] Customer invoice detail failed:', error);
    return NextResponse.json({ error: 'We could not load this invoice right now.' }, { status: 500 });
  }
}

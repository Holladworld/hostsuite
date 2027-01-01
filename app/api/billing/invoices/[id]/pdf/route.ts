import { NextResponse } from 'next/server';
import { getVerifiedUser } from '@/lib/supabase-auth';
import { getCustomerInvoice } from '@/lib/billing/customer-invoice';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function safeText(value: unknown): string {
  return String(value ?? '')
    .normalize('NFKD')
    .replace(/[^\x20-\x7E]/g, '?')
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

function wrap(value: unknown, width = 88): string[] {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim();
  if (!text) return [];
  const words = text.split(' ');
  const lines: string[] = [];
  let line = '';
  for (const word of words) {
    if (line && (line + ' ' + word).length > width) {
      lines.push(line);
      line = word;
    } else line = line ? line + ' ' + word : word;
  }
  if (line) lines.push(line);
  return lines;
}

function buildPdf(lines: string[]): Uint8Array {
  const perPage = 48;
  const pages: string[][] = [];
  for (let i = 0; i < lines.length; i += perPage) pages.push(lines.slice(i, i + perPage));
  if (!pages.length) pages.push(['HostSuite invoice']);
  const objects: string[] = [];
  objects[1] = '<< /Type /Catalog /Pages 2 0 R >>';
  objects[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>';
  const pageRefs: number[] = [];
  pages.forEach((pageLines, index) => {
    const pageObject = 4 + index * 2;
    const contentObject = pageObject + 1;
    pageRefs.push(pageObject);
    const commands = [
      'BT',
      '/F1 10 Tf',
      '48 790 Td',
      '14 TL',
      ...pageLines.map((line, lineIndex) => `(${safeText(line)}) Tj${lineIndex < pageLines.length - 1 ? ' T*' : ''}`),
      'ET',
    ].join('\n');
    const stream = commands + '\n';
    objects[contentObject] = `<< /Length ${Buffer.byteLength(stream, 'ascii')} >>\nstream\n${stream}endstream`;
    objects[pageObject] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentObject} 0 R >>`;
  });
  objects[2] = `<< /Type /Pages /Kids [${pageRefs.map((ref) => `${ref} 0 R`).join(' ')}] /Count ${pageRefs.length} >>`;
  let output = '%PDF-1.4\n%HostSuite\n';
  const offsets = [0];
  for (let i = 1; i < objects.length; i++) {
    offsets[i] = Buffer.byteLength(output, 'ascii');
    output += `${i} 0 obj\n${objects[i]}\nendobj\n`;
  }
  const xrefOffset = Buffer.byteLength(output, 'ascii');
  output += `xref\n0 ${objects.length}\n0000000000 65535 f \n`;
  for (let i = 1; i < objects.length; i++) output += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  output += `trailer\n<< /Size ${objects.length} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;
  return new Uint8Array(Buffer.from(output, 'ascii'));
}

const money = (currency: string, value: unknown) => `${currency} ${Number(value ?? 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const date = (value: unknown) => value ? new Date(String(value)).toLocaleDateString('en-GB', { timeZone: 'UTC' }) : 'Not recorded';

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const authenticated = await getVerifiedUser(request);
    const user = authenticated?.user;
    if (!user) return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });
    const { id } = await context.params;
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) {
      return NextResponse.json({ error: 'Invoice not found.' }, { status: 404 });
    }
    const data = await getCustomerInvoice(id, user);
    if (!data) return NextResponse.json({ error: 'Invoice not found.' }, { status: 404 });
    const { invoice, order, items, customer, business, subscription } = data;
    const currency = invoice.currency;
    const lines: string[] = [
      'HOSTSUITE BY VOBELS',
      'INVOICE',
      `Invoice number: ${invoice.invoice_number}`,
      `Issue date: ${date(invoice.created_at)}`,
      `Payment status: ${invoice.status}`,
      '',
      'CUSTOMER',
      customer.name || 'Customer',
      customer.email,
      customer.phone,
      '',
      'BUSINESS DETAILS',
      business.name || 'Not provided',
      business.registrationNumber ? `Registration number: ${business.registrationNumber}` : '',
      business.address,
      [business.city, business.state, business.postalCode, business.country].filter(Boolean).join(', '),
      '',
      'ITEMS',
      'Description | Qty | Unit price | Line total',
      ...items.flatMap((item: { product_name: string; quantity: number; unit_price: number; total: number }) =>
        wrap(`${item.product_name} | ${item.quantity} | ${money(currency, item.unit_price)} | ${money(currency, item.total)}`)),
      '',
      `Subtotal: ${money(currency, order.subtotal)}`,
      `Discount: -${money(currency, order.discount_total)}`,
      `Tax: ${money(currency, order.tax_total)}`,
      `Credits: -${money(currency, order.credit_total)}`,
      `Checkout fee: ${money(currency, order.payment_fee_total)}`,
      `TOTAL: ${money(currency, order.total)}`,
      `Amount paid: ${money(currency, order.status === 'paid' ? order.total : 0)}`,
      '',
      'PAYMENT',
      `Status: ${order.status}`,
      `Provider: ${order.provider || 'Not recorded'}`,
      ...wrap(`Transaction reference: ${order.provider_reference || 'Not recorded'}`),
      `Paid date: ${date(order.paid_at)}`,
    ];
    if (subscription) lines.push(
      '', 'SUBSCRIPTION',
      `Service: ${subscription.serviceName || 'Subscription'}`,
      `Billing interval: ${subscription.interval || 'Not recorded'}`,
      `Period: ${date(subscription.periodStart)} to ${date(subscription.periodEnd)}`,
      `${subscription.autoRenew ? "Next renewal" : "Paid-through date"}: ${date(subscription.nextRenewalAt)}`,
    );
    lines.push('', 'HostSuite by Vobels Limited', 'Thank you for your business.');
    const pdf = buildPdf(lines);
    const filename = `HostSuite-${String(invoice.invoice_number).replace(/[^a-zA-Z0-9_-]/g, '-')}.pdf`;
    return new Response(pdf as unknown as BodyInit, {
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `attachment; filename="${filename}"`,
        'Cache-Control': 'private, no-store',
      },
    });
  } catch (error) {
    console.error('[HostSuite] Invoice PDF generation failed:', error);
    return NextResponse.json({ error: 'We could not generate this invoice right now.' }, { status: 500 });
  }
}

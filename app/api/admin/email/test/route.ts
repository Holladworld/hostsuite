import { NextResponse } from 'next/server';
import { verifyAdmin } from '@/lib/supabase-server';
import { createMailTransport, getMailConfiguration, getMailFrom } from '@/lib/mailer';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function validEmail(value: unknown): value is string {
  return typeof value === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

export async function POST(request: Request) {
  if (!(await verifyAdmin())) {
    return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
  }

  let recipient: unknown;
  try {
    ({ recipient } = await request.json());
  } catch {
    return NextResponse.json({ success: false, error: 'A valid recipient email is required.' }, { status: 400 });
  }

  if (!validEmail(recipient)) {
    return NextResponse.json({ success: false, error: 'A valid recipient email is required.' }, { status: 400 });
  }

  const config = getMailConfiguration();
  const transport = createMailTransport();
  const from = getMailFrom();
  if (!config || !transport || !from) {
    return NextResponse.json({
      success: false,
      error: 'SMTP is not fully configured. Check the HostSuite runtime secrets.',
      configured: false,
    }, { status: 503 });
  }

  try {
    await transport.verify();
    const sent = await transport.sendMail({
      from,
      to: recipient,
      subject: 'HostSuite email delivery test',
      text: 'This is a test email from HostSuite by Vobels. Your transactional SMTP connection is working.',
      html: '<div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;padding:28px;color:#171717"><h2 style="margin:0 0 16px">HostSuite email test</h2><p>This is a test email from <strong>HostSuite by Vobels</strong>.</p><p>Your transactional SMTP connection authenticated and accepted this message.</p></div>',
    });

    return NextResponse.json({
      success: true,
      configured: true,
      verified: true,
      accepted: sent.accepted.length > 0,
      messageId: sent.messageId,
      recipient,
      message: 'SMTP authenticated and the test message was accepted by the mail server. Check the recipient inbox and Sender activity to confirm delivery.',
    });
  } catch (error) {
    const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : 'SMTP_ERROR';
    console.error('[admin-email-test] SMTP verification or send failed:', code);
    return NextResponse.json({
      success: false,
      configured: true,
      verified: false,
      error: 'Sender SMTP verification or test delivery failed. Check the Sender SMTP credentials, allowed sender identity, and port/TLS settings.',
      code,
    }, { status: 502 });
  } finally {
    transport.close();
  }
}

import 'server-only';

import nodemailer from 'nodemailer';

export type MailConfiguration = {
  host: string;
  port: number;
  user: string;
  pass: string;
  fromEmail: string;
  fromName: string;
};

export function getMailConfiguration(): MailConfiguration | null {
  const host = process.env.SMTP_HOST?.trim();
  const port = Number(process.env.SMTP_PORT || 587);
  const user = process.env.SMTP_USER?.trim();
  const pass = process.env.SMTP_PASS;
  const fromEmail = process.env.SMTP_FROM_EMAIL?.trim() || user;
  const fromName = process.env.SMTP_FROM_NAME?.trim() || 'HostSuite by Vobels';

  if (!host || !user || !pass || !fromEmail || !Number.isInteger(port) || port < 1 || port > 65535) {
    return null;
  }

  return { host, port, user, pass, fromEmail, fromName };
}

export function createMailTransport() {
  const config = getMailConfiguration();
  if (!config) return null;

  return nodemailer.createTransport({
    host: config.host,
    port: config.port,
    secure: config.port === 465,
    ...(config.port === 587 ? { requireTLS: true } : {}),
    auth: { user: config.user, pass: config.pass },
  });
}

export function getMailFrom() {
  const config = getMailConfiguration();
  if (!config) return null;
  return { name: config.fromName, address: config.fromEmail };
}

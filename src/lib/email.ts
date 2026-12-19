import nodemailer from 'nodemailer';
import { ensureSystemCACerts } from './system-ca';

export interface SendResetEmailOptions {
  to: string;
  resetUrl: string;
}

interface ResolvedSmtpConfig {
  host: string;
  port: number;
  secure: boolean;
  user: string;
  pass: string;
  from: string;
}

function isGmailAddress(email?: string): boolean {
  if (!email) return false;
  const lower = email.toLowerCase();
  return lower.endsWith('@gmail.com') || lower.endsWith('@googlemail.com');
}

function resolveSmtpConfig(): ResolvedSmtpConfig | null {
  const user =
    process.env.SMTP_USER?.trim() || process.env.GMAIL_USER?.trim() || '';
  const pass =
    process.env.SMTP_PASS?.trim() || process.env.GMAIL_APP_PASSWORD?.trim() || '';

  if (!user || !pass) return null;

  const isGmail = isGmailAddress(user);
  const host = process.env.SMTP_HOST?.trim() || (isGmail ? 'smtp.gmail.com' : '');
  if (!host) return null;

  const defaultPort = host === 'smtp.gmail.com' ? '465' : '587';
  const port = Number(process.env.SMTP_PORT || defaultPort);
  const secure = process.env.SMTP_SECURE === 'true' || port === 465;
  const from =
    process.env.SMTP_FROM?.trim() ||
    process.env.EMAIL_FROM?.trim() ||
    `Task Tracker <${user}>`;

  return { host, port, secure, user, pass, from };
}

export function hasCustomEmailProvider(): boolean {
  if (process.env.RESEND_API_KEY?.trim()) {
    return true;
  }

  return Boolean(resolveSmtpConfig());
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function buildResetEmailContent(resetUrl: string): {
  subject: string;
  text: string;
  html: string;
} {
  const safeUrl = escapeHtml(resetUrl);
  const subject = 'Reset your Task Tracker password';

  const text = [
    'Task Tracker — Password Reset',
    '',
    'We received a request to reset your Task Tracker password.',
    'Open the link below to choose a new password:',
    '',
    resetUrl,
    '',
    'If you did not request a password reset, you can safely ignore this email.',
  ].join('\n');

  const html = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${subject}</title>
  </head>
  <body style="margin:0;padding:24px;background-color:#0F1215;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#D9DEE5;">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:520px;margin:0 auto;background-color:#171A1F;border:1px solid #2A3038;border-top:3px solid #FF3B30;border-radius:16px;overflow:hidden;">
      <tr>
        <td style="padding:32px 28px;">
          <p style="margin:0 0 8px;font-size:11px;letter-spacing:0.2em;text-transform:uppercase;color:#FF5A4F;font-weight:600;">
            Task Tracker
          </p>
          <h1 style="margin:0 0 14px;font-size:24px;font-weight:500;color:#E6EAF0;">
            Reset your password
          </h1>
          <p style="margin:0 0 24px;font-size:14px;line-height:1.6;color:#9AA3AE;">
            We received a request to reset the password for your Task Tracker account. Click the button below to set a new password.
          </p>
          <table role="presentation" cellspacing="0" cellpadding="0" style="margin:0 0 24px;">
            <tr>
              <td style="border-radius:999px;background-color:#E6EAF0;">
                <a href="${safeUrl}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:12px 24px;font-size:13px;font-weight:600;color:#0F1215;text-decoration:none;border-radius:999px;">
                  Reset Password
                </a>
              </td>
            </tr>
          </table>
          <p style="margin:0 0 10px;font-size:12px;line-height:1.5;color:#8B94A1;">
            If the button does not work, copy and paste this link into your browser:
          </p>
          <p style="margin:0 0 24px;font-size:11px;line-height:1.5;word-break:break-all;color:#D9DEE5;background-color:#1F242B;border:1px solid #2A3038;border-radius:10px;padding:10px 12px;">
            ${safeUrl}
          </p>
          <p style="margin:0;font-size:12px;line-height:1.5;color:#8B94A1;border-top:1px solid #2A3038;padding-top:16px;">
            If you didn&apos;t request this, you can safely ignore this email. Your password will remain unchanged.
          </p>
        </td>
      </tr>
    </table>
  </body>
</html>`;

  return { subject, text, html };
}

async function deliverEmail(params: {
  to: string;
  subject: string;
  text: string;
  html: string;
}): Promise<{ provider: 'resend' | 'smtp' }> {
  ensureSystemCACerts();
  const { to, subject, text, html } = params;

  const resendApiKey = process.env.RESEND_API_KEY?.trim();
  if (resendApiKey) {
    const from =
      process.env.EMAIL_FROM?.trim() || 'Task Tracker <onboarding@resend.dev>';

    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${resendApiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from,
        to: [to],
        subject,
        text,
        html,
      }),
    });

    if (!response.ok) {
      const errBody = await response.text().catch(() => '');
      throw new Error(
        `Email delivery failed via Resend (${response.status}): ${errBody || response.statusText}`
      );
    }

    return { provider: 'resend' };
  }

  const smtpConfig = resolveSmtpConfig();
  if (!smtpConfig) {
    throw new Error('No custom email provider is configured.');
  }

  const transporter = nodemailer.createTransport({
    host: smtpConfig.host,
    port: smtpConfig.port,
    secure: smtpConfig.secure,
    auth: {
      user: smtpConfig.user,
      pass: smtpConfig.pass,
    },
  });

  await transporter.sendMail({
    from: smtpConfig.from,
    to,
    subject,
    text,
    html,
  });

  return { provider: 'smtp' };
}

export async function sendPasswordResetEmail({
  to,
  resetUrl,
}: SendResetEmailOptions): Promise<{ provider: 'resend' | 'smtp' }> {
  const { subject, text, html } = buildResetEmailContent(resetUrl);
  return deliverEmail({ to, subject, text, html });
}

export async function sendDeadlineReminderEmail(params: {
  to: string;
  name: string;
  date: string;
  pendingCount: number;
}): Promise<{ provider: 'resend' | 'smtp' }> {
  const safeName = escapeHtml(params.name);
  const safeDate = escapeHtml(params.date);
  const noun = params.pendingCount === 1 ? 'task' : 'tasks';
  const subject = `Reminder: ${params.pendingCount} unsubmitted ${noun} for ${params.date}`;
  const text = `Hi ${params.name},\n\nYou have ${params.pendingCount} unsubmitted ${noun} scheduled for ${params.date} in Task Tracker.\nPlease log in to submit your daily update.\n`;
  const html = `<!doctype html><html lang="en"><body style="margin:0;padding:24px;background:#0F1215;color:#D9DEE5;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;"><div style="max-width:480px;margin:0 auto;background:#171A1F;border:1px solid #2A3038;border-radius:14px;padding:24px;"><h2 style="margin:0 0 12px;color:#E6EAF0;font-weight:500;">Daily Task Reminder</h2><p style="margin:0 0 12px;font-size:14px;">Hi ${safeName},</p><p style="margin:0;font-size:14px;line-height:1.5;">You have <strong>${params.pendingCount}</strong> unsubmitted ${noun} scheduled for <strong>${safeDate}</strong> in Task Tracker. Please submit your update when ready.</p></div></body></html>`;
  return deliverEmail({ to: params.to, subject, text, html });
}

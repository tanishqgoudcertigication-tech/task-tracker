import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const sendMailMock = vi.fn();
const createTransportMock = vi.fn(() => ({
  sendMail: sendMailMock,
}));

vi.mock('nodemailer', () => ({
  default: {
    createTransport: createTransportMock,
  },
}));

describe('email helper', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    vi.resetModules();
    sendMailMock.mockReset();
    createTransportMock.mockClear();
    delete process.env.RESEND_API_KEY;
    delete process.env.EMAIL_FROM;
    delete process.env.SMTP_HOST;
    delete process.env.SMTP_PORT;
    delete process.env.SMTP_SECURE;
    delete process.env.SMTP_USER;
    delete process.env.SMTP_PASS;
    delete process.env.SMTP_FROM;
    delete process.env.GMAIL_USER;
    delete process.env.GMAIL_APP_PASSWORD;
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    vi.unstubAllGlobals();
  });

  it('hasCustomEmailProvider detects Resend and complete SMTP configurations only', async () => {
    const { hasCustomEmailProvider } = await import('@/lib/email');
    expect(hasCustomEmailProvider()).toBe(false);

    process.env.SMTP_HOST = 'smtp.example.com';
    process.env.SMTP_USER = 'mailer@example.com';
    expect(hasCustomEmailProvider()).toBe(false);

    process.env.SMTP_PASS = 'secret';
    expect(hasCustomEmailProvider()).toBe(true);

    delete process.env.SMTP_PASS;
    process.env.RESEND_API_KEY = 're_test_123';
    expect(hasCustomEmailProvider()).toBe(true);
  });

  it('sends escaped HTML & text emails via Resend when RESEND_API_KEY is configured', async () => {
    process.env.RESEND_API_KEY = 're_test_key';
    process.env.EMAIL_FROM = 'Task Tracker <noreply@example.com>';

    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ id: 'email_1' }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    const { sendPasswordResetEmail } = await import('@/lib/email');
    const result = await sendPasswordResetEmail({
      to: 'user@example.com',
      resetUrl: 'https://app.example.com/reset-password?token_hash=abc&type=recovery',
    });

    expect(result).toEqual({ provider: 'resend' });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.resend.com/emails');
    expect(init.method).toBe('POST');

    const payload = JSON.parse(String(init.body));
    expect(payload.from).toBe('Task Tracker <noreply@example.com>');
    expect(payload.to).toEqual(['user@example.com']);
    expect(payload.html).toContain('token_hash=abc&amp;type=recovery');
    expect(payload.text).toContain('token_hash=abc&type=recovery');
  });

  it('throws clear error when Resend API responds with non-OK status', async () => {
    process.env.RESEND_API_KEY = 're_test_key';
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('Invalid API key', { status: 403, statusText: 'Forbidden' }))
    );

    const { sendPasswordResetEmail } = await import('@/lib/email');
    await expect(
      sendPasswordResetEmail({
        to: 'user@example.com',
        resetUrl: 'https://app.example.com/reset-password',
      })
    ).rejects.toThrow('Email delivery failed via Resend (403)');
  });

  it('sends via nodemailer SMTP when SMTP env vars are configured', async () => {
    process.env.SMTP_HOST = 'smtp.gmail.com';
    process.env.SMTP_PORT = '465';
    process.env.SMTP_USER = 'alerts@example.com';
    process.env.SMTP_PASS = 'app-password';

    sendMailMock.mockResolvedValue({ messageId: 'msg-1' });

    const { sendPasswordResetEmail } = await import('@/lib/email');
    const result = await sendPasswordResetEmail({
      to: 'teammate@example.com',
      resetUrl: 'https://app.example.com/reset-password?token_hash=xyz&type=recovery',
    });

    expect(result).toEqual({ provider: 'smtp' });
    expect(createTransportMock).toHaveBeenCalledWith({
      host: 'smtp.gmail.com',
      port: 465,
      secure: true,
      auth: {
        user: 'alerts@example.com',
        pass: 'app-password',
      },
    });
    expect(sendMailMock).toHaveBeenCalledWith(
      expect.objectContaining({
        from: 'Task Tracker <alerts@example.com>',
        to: 'teammate@example.com',
        subject: 'Reset your Task Tracker password',
      })
    );
  });

  it('supports GMAIL_USER and GMAIL_APP_PASSWORD shorthand via smtp.gmail.com:465', async () => {
    process.env.GMAIL_USER = 'team.alerts@gmail.com';
    process.env.GMAIL_APP_PASSWORD = 'abcd efgh ijkl mnop';
    sendMailMock.mockResolvedValue({ messageId: 'gmail-msg-1' });

    const { hasCustomEmailProvider, sendPasswordResetEmail } = await import('@/lib/email');
    expect(hasCustomEmailProvider()).toBe(true);

    const result = await sendPasswordResetEmail({
      to: 'recipient@gmail.com',
      resetUrl: 'https://app.example.com/reset-password?token_hash=g1&type=recovery',
    });

    expect(result).toEqual({ provider: 'smtp' });
    expect(createTransportMock).toHaveBeenCalledWith({
      host: 'smtp.gmail.com',
      port: 465,
      secure: true,
      auth: {
        user: 'team.alerts@gmail.com',
        pass: 'abcd efgh ijkl mnop',
      },
    });
  });

  it('throws when no custom email provider is configured', async () => {
    const { sendPasswordResetEmail } = await import('@/lib/email');
    await expect(
      sendPasswordResetEmail({
        to: 'user@example.com',
        resetUrl: 'https://app.example.com/reset-password',
      })
    ).rejects.toThrow('No custom email provider is configured.');
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const generateLinkMock = vi.fn();
const resetPasswordForEmailMock = vi.fn();
const createClientMock = vi.fn(() => ({
  auth: {
    resetPasswordForEmail: resetPasswordForEmailMock,
  },
}));
const hasCustomEmailProviderMock = vi.fn();
const sendPasswordResetEmailMock = vi.fn();

vi.mock('@supabase/supabase-js', () => ({
  createClient: createClientMock,
}));

vi.mock('@/lib/supabase-admin', () => ({
  getSupabaseAdmin: () => ({
    auth: {
      admin: {
        generateLink: generateLinkMock,
      },
    },
  }),
}));

vi.mock('@/lib/email', () => ({
  hasCustomEmailProvider: hasCustomEmailProviderMock,
  sendPasswordResetEmail: sendPasswordResetEmailMock,
}));

describe('POST /api/auth/forgot-password', () => {
  const originalEnv = { ...process.env };

  beforeEach(async () => {
    vi.clearAllMocks();
    const { _resetRateLimitStoreForTest } = await import('@/lib/security');
    _resetRateLimitStoreForTest();
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://example.supabase.co';
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon-key';
    delete process.env.NEXT_PUBLIC_SITE_URL;
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it('validates missing and malformed email inputs with 400', async () => {
    const { POST } = await import('@/app/api/auth/forgot-password/route');

    const resEmpty = await POST(
      new NextRequest('http://localhost:3000/api/auth/forgot-password', {
        method: 'POST',
        body: JSON.stringify({ email: '' }),
      })
    );
    expect(resEmpty.status).toBe(400);

    const resBad = await POST(
      new NextRequest('http://localhost:3000/api/auth/forgot-password', {
        method: 'POST',
        body: JSON.stringify({ email: 'bad-email' }),
      })
    );
    expect(resBad.status).toBe(400);
  });

  it('uses Supabase resetPasswordForEmail when no custom email provider is configured', async () => {
    process.env.NEXT_PUBLIC_SITE_URL = 'https://tracker.example.com';
    hasCustomEmailProviderMock.mockReturnValue(false);
    resetPasswordForEmailMock.mockResolvedValue({ data: {}, error: null });

    const { POST } = await import('@/app/api/auth/forgot-password/route');
    const res = await POST(
      new NextRequest('https://tracker.example.com/api/auth/forgot-password', {
        method: 'POST',
        headers: { origin: 'https://tracker.example.com' },
        body: JSON.stringify({ email: '  Alex@Example.COM ' }),
      })
    );

    expect(res.status).toBe(200);
    expect(resetPasswordForEmailMock).toHaveBeenCalledWith('alex@example.com', {
      redirectTo: 'https://tracker.example.com/reset-password',
    });
  });

  it('uses generateLink + sendPasswordResetEmail when custom email provider is configured', async () => {
    hasCustomEmailProviderMock.mockReturnValue(true);
    generateLinkMock.mockResolvedValue({
      data: {
        properties: {
          hashed_token: 'tok_123',
          action_link: 'https://example.supabase.co/auth/v1/verify?token=tok_123',
        },
      },
      error: null,
    });
    sendPasswordResetEmailMock.mockResolvedValue({ provider: 'smtp' });

    const { POST } = await import('@/app/api/auth/forgot-password/route');
    const res = await POST(
      new NextRequest('http://localhost:3000/api/auth/forgot-password', {
        method: 'POST',
        headers: { origin: 'http://localhost:3000' },
        body: JSON.stringify({ email: 'alex@example.com' }),
      })
    );

    expect(res.status).toBe(200);
    expect(sendPasswordResetEmailMock).toHaveBeenCalledWith({
      to: 'alex@example.com',
      resetUrl: 'http://localhost:3000/reset-password?token_hash=tok_123&type=recovery',
    });
  });

  it('returns 200 anti-enumeration response when generateLink reports user not found', async () => {
    hasCustomEmailProviderMock.mockReturnValue(true);
    generateLinkMock.mockResolvedValue({
      data: null,
      error: { message: 'User not found', status: 404 },
    });

    const { POST } = await import('@/app/api/auth/forgot-password/route');
    const res = await POST(
      new NextRequest('http://localhost:3000/api/auth/forgot-password', {
        method: 'POST',
        body: JSON.stringify({ email: 'missing@example.com' }),
      })
    );

    expect(res.status).toBe(200);
    expect(sendPasswordResetEmailMock).not.toHaveBeenCalled();
  });

  it('returns 429 when rate limited by Supabase', async () => {
    hasCustomEmailProviderMock.mockReturnValue(false);
    resetPasswordForEmailMock.mockResolvedValue({
      data: null,
      error: { message: 'Email rate limit exceeded', status: 429 },
    });

    const { POST } = await import('@/app/api/auth/forgot-password/route');
    const res = await POST(
      new NextRequest('http://localhost:3000/api/auth/forgot-password', {
        method: 'POST',
        body: JSON.stringify({ email: 'alex@example.com' }),
      })
    );

    expect(res.status).toBe(429);
  });

  it('maps low-level fetch failed errors to friendly 503 response', async () => {
    hasCustomEmailProviderMock.mockReturnValue(false);
    resetPasswordForEmailMock.mockResolvedValue({
      data: null,
      error: { message: 'fetch failed' },
    });

    const { POST } = await import('@/app/api/auth/forgot-password/route');
    const res = await POST(
      new NextRequest('http://localhost:3000/api/auth/forgot-password', {
        method: 'POST',
        body: JSON.stringify({ email: 'alex@example.com' }),
      })
    );
    const body = await res.json();

    expect(res.status).toBe(503);
    expect(body.error).toMatch(/Unable to reach the authentication service/i);
  });

  it('prevents Host and Origin header poisoning in generated reset links and rate-limits spam', async () => {
    hasCustomEmailProviderMock.mockReturnValue(true);
    generateLinkMock.mockResolvedValue({
      data: {
        properties: {
          hashed_token: 'tok-safe',
        },
      },
      error: null,
    });
    sendPasswordResetEmailMock.mockResolvedValue({ provider: 'smtp' });

    const { POST } = await import('@/app/api/auth/forgot-password/route');

    const res = await POST(
      new NextRequest('http://localhost:3000/api/auth/forgot-password', {
        method: 'POST',
        headers: {
          origin: 'https://evil-phishing.example.com',
          host: 'evil-phishing.example.com',
        },
        body: JSON.stringify({ email: 'victim@example.com' }),
      })
    );
    expect(res.status).toBe(200);
    expect(sendPasswordResetEmailMock).toHaveBeenCalledWith(
      expect.objectContaining({
        resetUrl: 'http://localhost:3000/reset-password?token_hash=tok-safe&type=recovery',
      })
    );

    // Exhaust remaining per-email quota (5 max per 15m)
    for (let i = 0; i < 4; i++) {
      const okRes = await POST(
        new NextRequest('http://localhost:3000/api/auth/forgot-password', {
          method: 'POST',
          body: JSON.stringify({ email: 'victim@example.com' }),
        })
      );
      expect(okRes.status).toBe(200);
    }

    const throttled = await POST(
      new NextRequest('http://localhost:3000/api/auth/forgot-password', {
        method: 'POST',
        body: JSON.stringify({ email: 'victim@example.com' }),
      })
    );
    expect(throttled.status).toBe(429);
    expect(throttled.headers.get('Retry-After')).toBeTruthy();
  });
});

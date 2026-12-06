import { createClient } from '@supabase/supabase-js';
import { NextRequest, NextResponse } from 'next/server';
import { getSupabaseAdmin } from '@/lib/supabase-admin';
import { hasCustomEmailProvider, sendPasswordResetEmail } from '@/lib/email';
import { ensureSystemCACerts } from '@/lib/system-ca';
import {
  consumeRateLimit,
  enforceMinimumResponseTime,
  getClientIp,
  hashAuditValue,
  resolveSafeSiteOrigin,
} from '@/lib/security';

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const GENERIC_SUCCESS_MESSAGE =
  "If an account exists for that email address, we've sent a password reset link. Please check your inbox and spam folder.";
const NO_STORE_HEADERS = { 'Cache-Control': 'no-store' };

function isUserNotFoundError(message: string, status?: number): boolean {
  if (status === 404) return true;
  const lower = message.toLowerCase();
  return (
    lower.includes('not found') ||
    lower.includes('unable to find') ||
    lower.includes('no user')
  );
}

function isRateLimitError(message: string, status?: number): boolean {
  if (status === 429) return true;
  const lower = message.toLowerCase();
  return (
    lower.includes('rate limit') ||
    lower.includes('security purposes') ||
    lower.includes('too many')
  );
}

function isNetworkFetchError(message: string): boolean {
  const lower = message.toLowerCase();
  return (
    lower.includes('fetch failed') ||
    lower.includes('econnreset') ||
    lower.includes('etimedout') ||
    lower.includes('unable to verify')
  );
}

export async function POST(request: NextRequest) {
  const startedAt = Date.now();
  const minFloorMs = process.env.VITEST ? 0 : 220;

  try {
    ensureSystemCACerts();

    const clientIp = getClientIp(request);
    const ipLimit = consumeRateLimit(`fp:ip:${hashAuditValue(clientIp)}`, 20, 15 * 60_000);
    if (!ipLimit.allowed) {
      return NextResponse.json(
        { error: 'Too many password reset requests. Please wait a few minutes and try again.' },
        {
          status: 429,
          headers: { ...NO_STORE_HEADERS, 'Retry-After': String(ipLimit.retryAfterSeconds) },
        }
      );
    }

    const body = await request.json().catch(() => null);
    const rawEmail = body?.email;

    if (!rawEmail || typeof rawEmail !== 'string') {
      return NextResponse.json(
        { error: 'Please enter your email address.' },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    const normalizedEmail = rawEmail.trim().toLowerCase();
    if (!EMAIL_REGEX.test(normalizedEmail)) {
      return NextResponse.json(
        { error: 'Please enter a valid email address.' },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    const emailLimit = consumeRateLimit(
      `fp:email:${hashAuditValue(normalizedEmail)}`,
      5,
      15 * 60_000
    );
    if (!emailLimit.allowed) {
      return NextResponse.json(
        { error: 'Too many password reset requests for this email. Please wait before retrying.' },
        {
          status: 429,
          headers: { ...NO_STORE_HEADERS, 'Retry-After': String(emailLimit.retryAfterSeconds) },
        }
      );
    }

    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

    if (!supabaseUrl || !anonKey) {
      return NextResponse.json(
        { error: 'Server authentication configuration is missing.' },
        { status: 500, headers: NO_STORE_HEADERS }
      );
    }

    const origin = resolveSafeSiteOrigin(request);
    const redirectTo = `${origin}/reset-password`;

    // If Resend or custom SMTP is configured, generate a Supabase recovery link
    // via Admin API and deliver it through our branded email sender.
    if (hasCustomEmailProvider()) {
      const supabaseAdmin = getSupabaseAdmin();
      const { data, error } = await supabaseAdmin.auth.admin.generateLink({
        type: 'recovery',
        email: normalizedEmail,
        options: { redirectTo },
      });

      if (error) {
        if (isUserNotFoundError(error.message, error.status)) {
          await enforceMinimumResponseTime(startedAt, minFloorMs);
          return NextResponse.json(
            { success: true, message: GENERIC_SUCCESS_MESSAGE },
            { headers: NO_STORE_HEADERS }
          );
        }

        if (isRateLimitError(error.message, error.status)) {
          return NextResponse.json(
            {
              error:
                'Too many password reset requests. Please wait a minute and try again.',
            },
            { status: 429 }
          );
        }

        console.error('generateLink recovery error:', error.message);
        return NextResponse.json(
          { error: 'Unable to process password reset right now. Please try again.' },
          { status: 500 }
        );
      }

      const hashedToken = data?.properties?.hashed_token;
      const resetUrl = hashedToken
        ? `${redirectTo}?token_hash=${encodeURIComponent(hashedToken)}&type=recovery`
        : data?.properties?.action_link;

      if (!resetUrl) {
        return NextResponse.json(
          { error: 'Failed to generate password reset link.' },
          { status: 500 }
        );
      }

      const { provider } = await sendPasswordResetEmail({
        to: normalizedEmail,
        resetUrl,
      });

      return NextResponse.json({
        success: true,
        message: GENERIC_SUCCESS_MESSAGE,
        deliveryProvider: provider,
      });
    }

    console.warn(
      'Password reset using Supabase built-in emailer (rate-limited to ~2 emails/hour; Gmail may filter shared IP). Configure GMAIL_USER + GMAIL_APP_PASSWORD or SMTP_* in .env.local for reliable delivery.'
    );

    // Default path: use Supabase Auth's built-in email delivery (or Supabase Dashboard SMTP).
    const anonClient = createClient(supabaseUrl, anonKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
      },
    });

    const { error } = await anonClient.auth.resetPasswordForEmail(
      normalizedEmail,
      { redirectTo }
    );

    if (error) {
      if (isRateLimitError(error.message, error.status)) {
        return NextResponse.json(
          {
            error:
              'Too many password reset requests. Please wait a minute and try again.',
          },
          { status: 429 }
        );
      }

      if (isNetworkFetchError(error.message)) {
        console.error('resetPasswordForEmail network error:', error.message);
        return NextResponse.json(
          {
            error:
              'Unable to reach the authentication service right now. Please try again in a moment.',
          },
          { status: 503 }
        );
      }

      console.error('resetPasswordForEmail error:', error.message);
      return NextResponse.json(
        { error: error.message || 'Failed to send password reset email.' },
        { status: 400 }
      );
    }

    return NextResponse.json({
      success: true,
      message: GENERIC_SUCCESS_MESSAGE,
      deliveryProvider: 'supabase-default',
    });
  } catch (err: unknown) {
    console.error('Unexpected error in forgot-password route:', err);
    const rawMsg =
      err instanceof Error ? err.message : 'Unable to send password reset email.';
    const isNetwork = isNetworkFetchError(rawMsg);
    return NextResponse.json(
      {
        error: isNetwork
          ? 'Unable to reach the authentication service right now. Please try again in a moment.'
          : rawMsg,
      },
      { status: isNetwork ? 503 : 500 }
    );
  }
}

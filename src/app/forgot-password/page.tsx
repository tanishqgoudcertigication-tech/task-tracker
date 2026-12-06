'use client';

import React, { FormEvent, Suspense, useEffect, useId, useRef, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { AuthCardShell } from '@/components/auth-card-shell';

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const RESEND_COOLDOWN_SECONDS = 60;

function ForgotPasswordForm() {
  const searchParams = useSearchParams();
  const initialEmail = searchParams.get('email') || '';

  const [email, setEmail] = useState(initialEmail);
  const [hasBlurred, setHasBlurred] = useState(false);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [serverError, setServerError] = useState<string | null>(null);
  const [submittedEmail, setSubmittedEmail] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [deliveryProvider, setDeliveryProvider] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [cooldown, setCooldown] = useState(0);

  const emailInputRef = useRef<HTMLInputElement>(null);
  const emailId = useId();
  const errorId = useId();
  const hintId = useId();

  useEffect(() => {
    emailInputRef.current?.focus();
  }, []);

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = setInterval(() => {
      setCooldown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => clearInterval(timer);
  }, [cooldown]);

  const validateEmailValue = (value: string): string | null => {
    const trimmed = value.trim();
    if (!trimmed) {
      return 'Please enter your email address.';
    }
    if (!EMAIL_REGEX.test(trimmed)) {
      return 'Please enter a valid email address (for example, name@example.com).';
    }
    return null;
  };

  const handleEmailChange = (value: string) => {
    setEmail(value);
    setServerError(null);
    if (hasBlurred) {
      const nextErr = validateEmailValue(value);
      setFieldError(nextErr);
    }
  };

  const handleEmailBlur = () => {
    setHasBlurred(true);
    setFieldError(validateEmailValue(email));
  };

  const requestResetEmail = async (targetEmail: string) => {
    setServerError(null);
    setSubmitting(true);

    try {
      const response = await fetch('/api/auth/forgot-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: targetEmail }),
      });

      const data = await response.json().catch(() => ({}));

      if (!response.ok) {
        setServerError(
          data?.error || 'Could not send reset email. Please try again.'
        );
        return;
      }

      setSubmittedEmail(targetEmail);
      setDeliveryProvider(data?.deliveryProvider || null);
      setSuccessMessage(
        data?.message ||
          "If an account exists for that email address, we've sent a password reset link."
      );
      setCooldown(RESEND_COOLDOWN_SECONDS);
    } catch {
      setServerError(
        'Network error while sending the reset email. Please check your connection and try again.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setHasBlurred(true);

    const validationError = validateEmailValue(email);
    setFieldError(validationError);

    if (validationError) {
      emailInputRef.current?.focus();
      return;
    }

    await requestResetEmail(email.trim().toLowerCase());
  };

  const handleResend = async () => {
    if (!submittedEmail || cooldown > 0 || submitting) return;
    await requestResetEmail(submittedEmail);
  };

  if (submittedEmail && successMessage) {
    return (
      <AuthCardShell
        eyebrow="Check Your Inbox"
        title="Reset link sent"
        subtitle="Follow the instructions in your email to choose a new password."
      >
        <div className="space-y-5">
          <div
            role="status"
            aria-live="polite"
            className="p-4 rounded-xl bg-[#34C759]/10 border border-[#34C759]/30 text-xs text-[var(--tt-text)] leading-relaxed space-y-2"
          >
            <div className="flex items-center gap-2 font-medium text-[var(--tt-text-strong)]">
              <span className="w-2 h-2 rounded-full bg-[var(--tt-green)] shadow-[0_0_6px_var(--tt-green)] shrink-0" />
              <span>Email requested for {submittedEmail}</span>
            </div>
            <p className="text-[var(--tt-text-muted)]">{successMessage}</p>
            {deliveryProvider === 'supabase-default' && (
              <p className="text-[11px] text-[var(--tt-amber)] bg-[#FFB020]/10 border border-[#FFB020]/25 rounded-lg px-2.5 py-2 leading-relaxed">
                Heads up: this project is currently using Supabase&apos;s built-in mailer (capped at ~2 emails/hour and often filtered by Gmail). For reliable Gmail inbox delivery, set <code className="font-mono">GMAIL_USER</code> and <code className="font-mono">GMAIL_APP_PASSWORD</code> in <code className="font-mono">.env.local</code>.
              </p>
            )}
          </div>

          {serverError && (
            <p
              role="alert"
              className="text-xs text-[var(--tt-accent)] flex items-center gap-2 p-3 rounded-xl bg-[#FF3B30]/10 border border-[#FF3B30]/30"
            >
              <span className="w-1.5 h-1.5 rounded-full bg-[var(--tt-accent)] shrink-0" />
              <span>{serverError}</span>
            </p>
          )}

          <div className="space-y-2.5">
            <button
              type="button"
              onClick={handleResend}
              disabled={cooldown > 0 || submitting}
              className="w-full min-h-[44px] rounded-full bg-[var(--tt-cta-bg)] text-[var(--tt-cta-text)] text-xs font-semibold hover:bg-[var(--tt-cta-hover)] active:scale-[0.98] disabled:opacity-50 disabled:cursor-not-allowed transition-all duration-150 shadow-md flex items-center justify-center gap-2 cursor-pointer"
            >
              {submitting ? (
                <>
                  <span className="w-4 h-4 border-2 border-current/30 border-t-current rounded-full animate-spin" />
                  <span>Sending...</span>
                </>
              ) : cooldown > 0 ? (
                <span>Resend email in {cooldown}s</span>
              ) : (
                <span>Resend reset email</span>
              )}
            </button>

            <button
              type="button"
              onClick={() => {
                setSubmittedEmail(null);
                setSuccessMessage(null);
                setServerError(null);
              }}
              className="w-full min-h-[40px] rounded-full bg-[var(--tt-surface)] border border-[var(--tt-border)] text-xs font-medium text-[var(--tt-text)] hover:bg-[var(--tt-surface-hover)] hover:text-[var(--tt-text-strong)] transition-colors cursor-pointer"
            >
              Use a different email
            </button>
          </div>

          <p className="text-center text-xs text-[var(--tt-text-muted)] pt-1">
            Remembered your password?{' '}
            <Link
              href="/login"
              className="text-[var(--tt-text-strong)] hover:underline underline-offset-2"
            >
              Return to log in
            </Link>
          </p>
        </div>
      </AuthCardShell>
    );
  }

  return (
    <AuthCardShell
      eyebrow="Account Recovery"
      title="Forgot password?"
      subtitle="Enter the email address associated with your account and we'll send you a link to reset your password."
    >
      <form
        onSubmit={handleSubmit}
        method="POST"
        noValidate
        className="space-y-4"
        aria-labelledby="auth-card-heading"
      >
        {serverError && (
          <div
            role="alert"
            className="text-xs text-[var(--tt-accent)] flex items-center gap-2 p-3 rounded-xl bg-[#FF3B30]/10 border border-[#FF3B30]/30"
          >
            <span className="w-1.5 h-1.5 rounded-full bg-[var(--tt-accent)] shrink-0" />
            <span>{serverError}</span>
          </div>
        )}

        <div>
          <label
            htmlFor={emailId}
            className="block text-xs font-medium text-[var(--tt-text-muted)] mb-1.5"
          >
            Email address <span aria-hidden="true" className="text-[var(--tt-accent-text)]">*</span>
          </label>
          <p id={hintId} className="text-[11px] text-[var(--tt-text-muted)]/85 mb-2">
            We&apos;ll email a one-time recovery link to this address.
          </p>
          <input
            ref={emailInputRef}
            id={emailId}
            name="email"
            type="email"
            autoComplete="username"
            required
            spellCheck={false}
            autoCapitalize="none"
            autoCorrect="off"
            enterKeyHint="done"
            value={email}
            onChange={(e) => handleEmailChange(e.target.value)}
            onBlur={handleEmailBlur}
            aria-invalid={fieldError ? 'true' : 'false'}
            aria-describedby={fieldError ? `${hintId} ${errorId}` : hintId}
            placeholder="name@example.com"
            className={`block w-full min-h-[48px] rounded-xl border bg-[var(--tt-surface)] px-3.5 py-2.5 text-base sm:text-xs text-[var(--tt-text-strong)] placeholder-[var(--tt-text-muted)]/50 shadow-xs focus:outline-none focus:ring-2 transition-colors ${
              fieldError
                ? 'border-[var(--tt-accent)] focus:border-[var(--tt-accent)] focus:ring-[#FF3B30]/40'
                : 'border-[var(--tt-border-auth)] focus:border-[var(--tt-accent)] focus:ring-[#FF3B30]/40 focus:shadow-[0_0_12px_rgba(255,59,48,0.25)]'
            }`}
          />
          {fieldError && (
            <p
              id={errorId}
              role="alert"
              className="mt-1.5 text-[11px] text-[var(--tt-accent-text)] flex items-center gap-1.5"
            >
              <span aria-hidden="true">✕</span>
              <span>{fieldError}</span>
            </p>
          )}
        </div>

        <div className="pt-2">
          <button
            type="submit"
            disabled={submitting}
            className="w-full min-h-[48px] rounded-full bg-[var(--tt-cta-bg)] text-[var(--tt-cta-text)] text-xs font-semibold hover:bg-[var(--tt-cta-hover)] active:scale-[0.98] disabled:opacity-60 transition-all duration-150 shadow-md flex items-center justify-center gap-2 cursor-pointer"
          >
            {submitting ? (
              <>
                <span className="w-4 h-4 border-2 border-current/30 border-t-current rounded-full animate-spin" />
                <span>Sending reset link...</span>
              </>
            ) : (
              <span>Send reset link</span>
            )}
          </button>
        </div>

        <p className="text-center text-xs text-[var(--tt-text-muted)] pt-1">
          Remembered your password?{' '}
          <Link
            href="/login"
            className="text-[var(--tt-text-strong)] hover:underline underline-offset-2"
          >
            Back to log in
          </Link>
        </p>
      </form>
    </AuthCardShell>
  );
}

export default function ForgotPasswordPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen flex items-center justify-center bg-[var(--tt-bg-intro)] p-4">
          <div className="w-6 h-6 border-2 border-[var(--tt-border-auth)] border-t-[var(--tt-accent)] rounded-full animate-spin" />
        </div>
      }
    >
      <ForgotPasswordForm />
    </Suspense>
  );
}

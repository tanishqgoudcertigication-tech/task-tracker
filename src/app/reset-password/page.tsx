'use client';

import React, { FormEvent, Suspense, useEffect, useId, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { AuthCardShell } from '@/components/auth-card-shell';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/context/auth-context';
import {
  MIN_STRONG_PASSWORD_LENGTH,
  validateStrongPassword,
} from '@/lib/password-policy';

function ResetPasswordForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const {
    user,
    profile,
    loading: authLoading,
    isPasswordRecovery,
    refreshProfile,
    clearPasswordRecovery,
    signOut,
  } = useAuth();

  const [verifying, setVerifying] = useState(true);
  const [sessionReady, setSessionReady] = useState(false);
  const [linkError, setLinkError] = useState<string | null>(null);

  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [hasBlurred, setHasBlurred] = useState(false);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [updated, setUpdated] = useState(false);

  const handledUrlTokenRef = useRef(false);
  const passwordInputRef = useRef<HTMLInputElement>(null);

  const passwordId = useId();
  const rulesId = useId();
  const errorId = useId();
  const toggleWarningId = useId();

  useEffect(() => {
    let cancelled = false;
    let fallbackTimer: ReturnType<typeof setTimeout> | undefined;

    async function verifyRecoverySession() {
      if (handledUrlTokenRef.current) return;

      const hashParams =
        typeof window !== 'undefined'
          ? new URLSearchParams(window.location.hash.replace(/^#/, ''))
          : new URLSearchParams();

      const urlError =
        searchParams.get('error_description') ||
        searchParams.get('error') ||
        hashParams.get('error_description') ||
        hashParams.get('error');

      if (urlError) {
        handledUrlTokenRef.current = true;
        if (!cancelled) {
          setLinkError(
            decodeURIComponent(urlError.replace(/\+/g, ' ')) ||
              'This password reset link is invalid or has expired.'
          );
          setVerifying(false);
        }
        return;
      }

      const tokenHash = searchParams.get('token_hash');
      const typeParam = searchParams.get('type');
      const code = searchParams.get('code');

      if (tokenHash && typeParam === 'recovery') {
        handledUrlTokenRef.current = true;
        const { error } = await supabase.auth.verifyOtp({
          token_hash: tokenHash,
          type: 'recovery',
        });

        if (cancelled) return;

        if (error) {
          setLinkError(
            error.message || 'This password reset link is invalid or has expired.'
          );
          setVerifying(false);
          return;
        }

        if (typeof window !== 'undefined') {
          window.history.replaceState(null, '', '/reset-password');
        }
        await refreshProfile();
        setSessionReady(true);
        setVerifying(false);
        return;
      }

      if (code) {
        handledUrlTokenRef.current = true;
        const { error } = await supabase.auth.exchangeCodeForSession(code);

        if (cancelled) return;

        if (error) {
          setLinkError(
            error.message || 'This password reset link is invalid or has expired.'
          );
          setVerifying(false);
          return;
        }

        if (typeof window !== 'undefined') {
          window.history.replaceState(null, '', '/reset-password');
        }
        await refreshProfile();
        setSessionReady(true);
        setVerifying(false);
        return;
      }

      // Check existing or hash-based recovery session
      if (!authLoading) {
        if (isPasswordRecovery || user) {
          if (!cancelled) {
            if (typeof window !== 'undefined' && window.location.hash) {
              window.history.replaceState(null, '', '/reset-password');
            }
            setSessionReady(true);
            setVerifying(false);
          }
          return;
        }

        const hasHashTokens =
          typeof window !== 'undefined' &&
          window.location.hash.includes('access_token=');

        if (!hasHashTokens) {
          const {
            data: { session },
          } = await supabase.auth.getSession();

          if (!cancelled) {
            if (session?.user) {
              setSessionReady(true);
            } else {
              setLinkError(
                'No active password reset session was found. Please request a new reset link.'
              );
            }
            setVerifying(false);
          }
        } else {
          // Wait briefly for Supabase client to parse hash tokens; fail gracefully if invalid
          fallbackTimer = setTimeout(async () => {
            if (cancelled) return;
            const {
              data: { session },
            } = await supabase.auth.getSession();
            if (cancelled) return;
            if (session?.user) {
              setSessionReady(true);
            } else {
              setLinkError(
                'This password reset link is invalid or has expired. Please request a new one.'
              );
            }
            setVerifying(false);
          }, 4000);
        }
      }
    }

    verifyRecoverySession();

    return () => {
      cancelled = true;
      if (fallbackTimer) clearTimeout(fallbackTimer);
    };
  }, [authLoading, isPasswordRecovery, user, searchParams, refreshProfile]);

  useEffect(() => {
    if (sessionReady && !updated) {
      const timer = setTimeout(() => {
        passwordInputRef.current?.focus();
      }, 50);
      return () => clearTimeout(timer);
    }
  }, [sessionReady, updated]);

  const validatePasswordValue = (value: string): string | null => {
    return validateStrongPassword(value);
  };

  const handlePasswordChange = (value: string) => {
    setPassword(value);
    setSubmitError(null);
    if (hasBlurred) {
      setFieldError(validatePasswordValue(value));
    }
  };

  const handlePasswordBlur = () => {
    setHasBlurred(true);
    setFieldError(validatePasswordValue(password));
  };

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setHasBlurred(true);
    setSubmitError(null);

    const validationError = validatePasswordValue(password);
    setFieldError(validationError);

    if (validationError) {
      passwordInputRef.current?.focus();
      return;
    }

    setSubmitting(true);

    try {
      const { error } = await supabase.auth.updateUser({
        password,
        data: { initial_password: null },
      });

      if (error) {
        setSubmitError(error.message || 'Failed to update password.');
        setSubmitting(false);
        return;
      }

      clearPasswordRecovery();
      await refreshProfile();
      setUpdated(true);
    } catch (err: unknown) {
      const msg =
        err instanceof Error
          ? err.message
          : 'An unexpected error occurred while updating your password.';
      setSubmitError(msg);
    } finally {
      setSubmitting(false);
    }
  };

  const handleContinueToDashboard = () => {
    const destination = profile?.role === 'admin' ? '/admin' : '/today';
    router.replace(destination);
  };

  if (verifying) {
    return (
      <AuthCardShell
        eyebrow="Verifying Link"
        title="Checking recovery link"
        subtitle="Please wait while we verify your password reset request."
      >
        <div className="py-8 flex flex-col items-center justify-center gap-3">
          <div className="w-7 h-7 border-2 border-[var(--tt-border-auth)] border-t-[var(--tt-accent)] rounded-full animate-spin" />
          <p className="text-xs text-[var(--tt-text-muted)]">Validating recovery session...</p>
        </div>
      </AuthCardShell>
    );
  }

  if (linkError || !sessionReady) {
    return (
      <AuthCardShell
        eyebrow="Link Expired"
        title="Reset link invalid"
        subtitle="Password reset links expire after a single use or a short period of time."
      >
        <div className="space-y-5">
          <div
            role="alert"
            className="text-xs text-[var(--tt-accent-text)] flex items-start gap-2.5 p-3.5 rounded-xl bg-[#FF3B30]/10 border border-[#FF3B30]/30 leading-relaxed"
          >
            <span className="w-1.5 h-1.5 rounded-full bg-[var(--tt-accent)] mt-1.5 shrink-0" />
            <span>
              {linkError ||
                'This password reset link is no longer valid. Please request a fresh one.'}
            </span>
          </div>

          <Link
            href="/forgot-password"
            className="w-full min-h-[48px] rounded-full bg-[var(--tt-cta-bg)] text-[var(--tt-cta-text)] text-xs font-semibold hover:bg-[var(--tt-cta-hover)] active:scale-[0.98] transition-all duration-150 shadow-md flex items-center justify-center"
          >
            Request a new reset link
          </Link>

          <p className="text-center text-xs text-[var(--tt-text-muted)]">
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

  if (updated) {
    return (
      <AuthCardShell
        eyebrow="All Set"
        title="Password updated"
        subtitle="Your Task Tracker password has been reset successfully."
      >
        <div className="space-y-5">
          <div
            role="status"
            aria-live="polite"
            className="p-4 rounded-xl bg-[#34C759]/10 border border-[#34C759]/30 text-xs text-[var(--tt-text)] flex items-center gap-2.5"
          >
            <span className="w-2 h-2 rounded-full bg-[var(--tt-green)] shadow-[0_0_6px_var(--tt-green)] shrink-0" />
            <span>Your new password is active and ready to use.</span>
          </div>

          <div className="space-y-2.5">
            <button
              type="button"
              onClick={handleContinueToDashboard}
              className="w-full min-h-[48px] rounded-full bg-[var(--tt-cta-bg)] text-[var(--tt-cta-text)] text-xs font-semibold hover:bg-[var(--tt-cta-hover)] active:scale-[0.98] transition-all duration-150 shadow-md flex items-center justify-center cursor-pointer"
            >
              Continue to Dashboard
            </button>

            <button
              type="button"
              onClick={() => signOut()}
              className="w-full min-h-[40px] rounded-full bg-[var(--tt-surface)] border border-[var(--tt-border)] text-xs font-medium text-[var(--tt-text)] hover:bg-[var(--tt-surface-hover)] hover:text-[var(--tt-text-strong)] transition-colors cursor-pointer"
            >
              Sign out &amp; log in again
            </button>
          </div>
        </div>
      </AuthCardShell>
    );
  }

  return (
    <AuthCardShell
      eyebrow="Create New Password"
      title="Reset your password"
      subtitle={
        user?.email
          ? `Choose a new password for ${user.email}.`
          : 'Choose a new password for your account.'
      }
    >
      <form
        onSubmit={handleSubmit}
        method="POST"
        noValidate
        className="space-y-4"
        aria-labelledby="auth-card-heading"
      >
        {submitError && (
          <div
            role="alert"
            className="text-xs text-[var(--tt-accent)] flex items-center gap-2 p-3 rounded-xl bg-[#FF3B30]/10 border border-[#FF3B30]/30"
          >
            <span className="w-1.5 h-1.5 rounded-full bg-[var(--tt-accent)] shrink-0" />
            <span>{submitError}</span>
          </div>
        )}

        <div>
          <label
            htmlFor={passwordId}
            className="block text-xs font-medium text-[var(--tt-text-muted)] mb-1.5"
          >
            New password <span aria-hidden="true" className="text-[var(--tt-accent-text)]">*</span>
          </label>

          {/* Constraints placed above the input so mobile keyboards don't obscure them */}
          <p
            id={rulesId}
            className={`text-[11px] mb-2 transition-colors ${
              fieldError ? 'text-[var(--tt-accent-text)]' : 'text-[var(--tt-text-muted)]/85'
            }`}
          >
            Must be at least {MIN_STRONG_PASSWORD_LENGTH} characters with a letter and a number or symbol.
          </p>

          <div className="relative">
            <input
              ref={passwordInputRef}
              id={passwordId}
              name="new-password"
              type={showPassword ? 'text' : 'password'}
              autoComplete="new-password"
              required
              minLength={MIN_STRONG_PASSWORD_LENGTH}
              enterKeyHint="done"
              value={password}
              onChange={(e) => handlePasswordChange(e.target.value)}
              onBlur={handlePasswordBlur}
              aria-invalid={fieldError ? 'true' : 'false'}
              aria-describedby={fieldError ? `${rulesId} ${errorId}` : rulesId}
              placeholder="Enter new password"
              className={`block w-full min-h-[48px] rounded-xl border bg-[var(--tt-surface)] px-3.5 py-2.5 pr-11 text-base sm:text-xs text-[var(--tt-text-strong)] placeholder-[var(--tt-text-muted)]/50 shadow-xs focus:outline-none focus:ring-2 transition-colors ${
                fieldError
                  ? 'border-[var(--tt-accent)] focus:border-[var(--tt-accent)] focus:ring-[#FF3B30]/40'
                  : 'border-[var(--tt-border-auth)] focus:border-[var(--tt-accent)] focus:ring-[#FF3B30]/40 focus:shadow-[0_0_12px_rgba(255,59,48,0.25)]'
              }`}
            />
            <button
              type="button"
              onClick={() => setShowPassword((prev) => !prev)}
              aria-pressed={showPassword}
              aria-label={showPassword ? 'Hide password' : 'Show password'}
              aria-describedby={toggleWarningId}
              title={showPassword ? 'Hide password' : 'Show password'}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 p-2 text-[var(--tt-text-muted)] hover:text-[var(--tt-text-strong)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--tt-accent)] rounded-lg transition-colors cursor-pointer z-10"
            >
              {showPassword ? (
                <svg
                  className="w-4 h-4"
                  fill="none"
                  stroke="currentColor"
                  viewBox="0 0 24 24"
                  aria-hidden="true"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth="1.5"
                    d="M3.98 8.223A10.477 10.477 0 001.934 12C3.226 16.338 7.244 19.5 12 19.5c.993 0 1.953-.138 2.863-.395M6.228 6.228A10.45 10.45 0 0112 4.5c4.756 0 8.773 3.162 10.065 7.498a10.523 10.523 0 01-4.293 5.774M6.228 6.228L3 3m3.228 3.228l3.65 3.65m7.894 7.894L21 21m-3.228-3.228l-3.65-3.65m0 0a3 3 0 10-4.243-4.243m4.242 4.242L9.88 9.88"
                  />
                </svg>
              ) : (
                <svg
                  className="w-4 h-4"
                  fill="none"
                  stroke="currentColor"
                  viewBox="0 0 24 24"
                  aria-hidden="true"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth="1.5"
                    d="M2.036 12.322a1.012 1.012 0 010-.639C3.423 7.51 7.36 4.5 12 4.5c4.638 0 8.573 3.007 9.963 7.178.07.207.07.431 0 .639C20.577 16.49 16.64 19.5 12 19.5c-4.638 0-8.573-3.007-9.963-7.178z"
                  />
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth="1.5"
                    d="M15 12a3 3 0 11-6 0 3 3 0 016 0z"
                  />
                </svg>
              )}
            </button>
            <span id={toggleWarningId} className="sr-only">
              Warning: toggling this will display your password on the screen.
            </span>
          </div>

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
                <span>Updating password...</span>
              </>
            ) : (
              <span>Save new password</span>
            )}
          </button>
        </div>
      </form>
    </AuthCardShell>
  );
}

export default function ResetPasswordPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen flex items-center justify-center bg-[var(--tt-bg-intro)] p-4">
          <div className="w-6 h-6 border-2 border-[var(--tt-border-auth)] border-t-[var(--tt-accent)] rounded-full animate-spin" />
        </div>
      }
    >
      <ResetPasswordForm />
    </Suspense>
  );
}

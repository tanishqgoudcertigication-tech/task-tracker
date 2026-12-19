'use client';

import React, {
  useState,
  useEffect,
  useRef,
  useCallback,
  useSyncExternalStore,
  FormEvent,
} from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  supabase,
  fetchProfileByUserId,
  validateLoginInput,
} from '@/lib/supabase';
import { useAuth } from '@/context/auth-context';
import { ThemeToggle } from '@/components/ui/theme-toggle';
import { SecuredLine } from '@/components/ui/secured-line';

let introSeenListeners: Array<() => void> = [];
function notifyIntroSeen() {
  introSeenListeners.forEach((l) => l());
}

function useIntroSeen(): boolean {
  return useSyncExternalStore(
    (callback) => {
      introSeenListeners.push(callback);
      return () => {
        introSeenListeners = introSeenListeners.filter((l) => l !== callback);
      };
    },
    () => {
      if (typeof window === 'undefined') return false;
      try {
        return sessionStorage.getItem('introSeen') === 'true';
      } catch {
        return false;
      }
    },
    () => false
  );
}

function usePrefersReducedMotion(): boolean {
  return useSyncExternalStore(
    (callback) => {
      if (typeof window === 'undefined' || !window.matchMedia) return () => {};
      const media = window.matchMedia('(prefers-reduced-motion: reduce)');
      media.addEventListener('change', callback);
      return () => media.removeEventListener('change', callback);
    },
    () => {
      if (typeof window === 'undefined' || !window.matchMedia) return false;
      return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    },
    () => false
  );
}

interface IntroExperienceProps {
  mode?: 'intro' | 'login';
}

export function IntroExperience({ mode = 'intro' }: IntroExperienceProps) {
  const router = useRouter();
  const {
    user,
    profile,
    loading: authLoading,
    isPasswordRecovery,
  } = useAuth();

  const isLoginMode = mode === 'login';
  const introSeen = useIntroSeen();
  const prefersReducedMotion = usePrefersReducedMotion();

  // Settled state: derived from login mode, repeat visit, reduced motion, or timeline finish
  const [animationFinished, setAnimationFinished] = useState(false);
  const [replayCount, setReplayCount] = useState(0);

  const isSettled = isLoginMode || introSeen || prefersReducedMotion || animationFinished;

  // Form states
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [mfaChallenge, setMfaChallenge] = useState<{
    factorId: string;
    userId: string;
  } | null>(null);
  const [mfaCode, setMfaCode] = useState('');

  const emailInputRef = useRef<HTMLInputElement>(null);
  const hasNavigatedRef = useRef(false);
  const submittingRef = useRef(false);

  // Warm post-login route bundles while the user enters credentials
  useEffect(() => {
    if (user) return;
    router.prefetch('/today');
    router.prefetch('/admin');
  }, [user, router]);

  // Focus email when settled or timer completes at 4.5s
  useEffect(() => {
    if (isSettled) {
      const timer = setTimeout(() => {
        emailInputRef.current?.focus();
      }, 50);
      return () => clearTimeout(timer);
    }

    // Normal play: timeline completes at 4.5s, focus email
    const timer = setTimeout(() => {
      setAnimationFinished(true);
      try {
        sessionStorage.setItem('introSeen', 'true');
        notifyIntroSeen();
      } catch {
        // ignore
      }
      emailInputRef.current?.focus();
    }, 4500);

    return () => clearTimeout(timer);
  }, [isSettled, replayCount]);

  // Redirect if logged in (or route to password reset if in recovery flow)
  useEffect(() => {
    if (authLoading) return;

    if (!user) {
      hasNavigatedRef.current = false;
      return;
    }

    if (hasNavigatedRef.current || mfaChallenge) return;

    if (isPasswordRecovery) {
      hasNavigatedRef.current = true;
      router.replace('/reset-password');
      return;
    }

    if (typeof window !== 'undefined') {
      const hash = window.location.hash;
      const search = window.location.search;
      if (hash.includes('type=recovery') || search.includes('type=recovery')) {
        hasNavigatedRef.current = true;
        router.replace(`/reset-password${search}${hash}`);
        return;
      }
    }

    if (user && profile) {
      hasNavigatedRef.current = true;
      if (profile.role === 'admin') {
        router.replace('/admin');
      } else {
        router.replace('/today');
      }
    }
  }, [authLoading, user, profile, isPasswordRecovery, mfaChallenge, router]);

  // Handle Skip Trigger (shows login card immediately)
  const handleSkip = useCallback((reason?: string) => {
    void reason;
    setAnimationFinished(true);
    try {
      sessionStorage.setItem('introSeen', 'true');
      notifyIntroSeen();
    } catch {
      // ignore
    }
    setTimeout(() => {
      emailInputRef.current?.focus();
    }, 50);
  }, []);

  // Replay Intro: clears sessionStorage and re-runs animation
  const handleReplayIntro = useCallback(() => {
    try {
      sessionStorage.removeItem('introSeen');
      notifyIntroSeen();
    } catch {
      // ignore
    }
    setAnimationFinished(false);
    setReplayCount((c) => c + 1);
  }, []);

  // Keyboard shortcut listener: Esc, Enter, Space skips intro when it's playing
  useEffect(() => {
    if (isSettled) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        handleSkip('keyboard');
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isSettled, handleSkip]);

  // Form submit handler
  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (submittingRef.current) return;

    const { email: cleanEmail, error: validationError } = validateLoginInput(
      email,
      password
    );
    if (validationError) {
      setErrorMsg(validationError);
      return;
    }

    submittingRef.current = true;
    setErrorMsg(null);
    setSubmitting(true);

    try {
      const { data, error } = await supabase.auth.signInWithPassword({
        email: cleanEmail,
        password,
      });

      if (error) {
        const lower = error.message.toLowerCase();
        if (lower.includes('failed to fetch') || lower.includes('fetch failed')) {
          setErrorMsg(
            'Unable to reach the authentication server. Please check your connection and try again.'
          );
        } else {
          setErrorMsg(error.message);
        }
        submittingRef.current = false;
        setSubmitting(false);
        return;
      }

      if (data.user) {
        // If user has a verified TOTP factor, require 6-digit MFA code before entering
        if (typeof supabase.auth.mfa?.getAuthenticatorAssuranceLevel === 'function') {
          const aalRes = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
          if (
            aalRes.data?.nextLevel === 'aal2' &&
            aalRes.data?.currentLevel !== 'aal2'
          ) {
            const factorsRes = await supabase.auth.mfa.listFactors();
            const verifiedFactor = (factorsRes.data?.totp || []).find(
              (f) => f.status === 'verified'
            );
            if (verifiedFactor) {
              setMfaChallenge({ factorId: verifiedFactor.id, userId: data.user.id });
              setMfaCode('');
              submittingRef.current = false;
              setSubmitting(false);
              return;
            }
          }
        }

        const { profile: userProfile, error: profileErr } =
          await fetchProfileByUserId(data.user.id);

        const destination =
          !profileErr && userProfile?.role === 'admin' ? '/admin' : '/today';

        if (!hasNavigatedRef.current) {
          hasNavigatedRef.current = true;
          router.replace(destination);
        }
      } else {
        submittingRef.current = false;
        setSubmitting(false);
      }
    } catch (err: unknown) {
      const rawMessage =
        err instanceof Error ? err.message : 'An unexpected error occurred';
      const lower = rawMessage.toLowerCase();
      setErrorMsg(
        lower.includes('failed to fetch') || lower.includes('fetch failed')
          ? 'Unable to reach the authentication server. Please check your connection and try again.'
          : rawMessage
      );
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  const handleMfaSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!mfaChallenge || submittingRef.current) return;
    const code = mfaCode.trim();
    if (code.length !== 6) {
      setErrorMsg('Please enter the 6-digit code from your authenticator app.');
      return;
    }

    submittingRef.current = true;
    setErrorMsg(null);
    setSubmitting(true);
    try {
      const challenge = await supabase.auth.mfa.challenge({
        factorId: mfaChallenge.factorId,
      });
      if (challenge.error || !challenge.data) {
        throw challenge.error || new Error('Could not create verification challenge.');
      }
      const verify = await supabase.auth.mfa.verify({
        factorId: mfaChallenge.factorId,
        challengeId: challenge.data.id,
        code,
      });
      if (verify.error) throw verify.error;

      const userId = mfaChallenge.userId;
      setMfaChallenge(null);
      const { profile: userProfile, error: profileErr } =
        await fetchProfileByUserId(userId);
      const destination =
        !profileErr && userProfile?.role === 'admin' ? '/admin' : '/today';
      if (!hasNavigatedRef.current) {
        hasNavigatedRef.current = true;
        router.replace(destination);
      }
    } catch (err: unknown) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Invalid verification code.'
      );
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  return (
    <div className="relative w-full min-h-screen bg-[var(--tt-bg-intro)] text-[var(--tt-text)] overflow-x-hidden flex items-center justify-center p-4 sm:p-6 lg:p-12 selection:bg-[#FF3B30]/30 selection:text-[var(--tt-text-strong)] transition-colors duration-200">
      {/* Background Hexagon Pattern (inline SVG) */}
      <svg className="absolute inset-0 w-full h-full pointer-events-none opacity-45" aria-hidden="true">
        <defs>
          <pattern
            id="hex-pattern"
            width="40"
            height="69.282"
            patternUnits="userSpaceOnUse"
          >
            <path
              d="M 40 0 L 20 11.547 L 0 0 L 0 23.094 L 20 34.641 L 40 23.094 Z M 0 34.641 L 20 46.188 L 40 34.641 L 40 57.735 L 20 69.282 L 0 57.735 Z"
              stroke="var(--tt-hex-stroke)"
              strokeWidth="1"
              fill="none"
            />
          </pattern>
        </defs>
        <rect width="100%" height="100%" fill="url(#hex-pattern)" />
      </svg>

      {/* Soft Signal Red Glow in top right corner */}
      <div className="absolute -top-32 -right-32 w-[600px] h-[600px] rounded-full bg-[#FF3B30]/[0.06] blur-[140px] pointer-events-none" aria-hidden="true" />

      {/* Top-right Controls: Theme Toggle & Skip Intro Pill */}
      <div className="fixed top-5 right-5 z-50 flex items-center gap-2.5">
        {!isSettled && (
          <button
            type="button"
            onClick={() => handleSkip('skip-button')}
            className="px-3.5 py-1.5 rounded-full bg-[var(--tt-card-auth)] hover:bg-[var(--tt-surface)] border border-[var(--tt-border-auth)] text-[11px] font-medium text-[var(--tt-text-strong)] tracking-wide transition-all duration-150 active:scale-[0.98] cursor-pointer shadow-lg backdrop-blur-md"
          >
            Skip intro →
          </button>
        )}
        <ThemeToggle className="!w-9 !h-9 shadow-lg backdrop-blur-md" />
      </div>

      {/* Main 3-Section Layout */}
      <div
        key={replayCount}
        onClick={!isSettled ? () => handleSkip('click') : undefined}
        className={`relative z-10 w-full max-w-6xl mx-auto flex flex-col md:flex-row items-center justify-between gap-8 lg:gap-12 py-8 ${
          isSettled ? 'scene-settled' : 'scene-animated'
        }`}
      >
        {/* 1. Left Column: Eyebrow, Title, Tagline, and Streak Medallion */}
        <div className="flex flex-col items-center md:items-start text-center md:text-left gap-6 max-w-sm">
          {/* Title Block */}
          <div className="intro-title-block space-y-2">
            <span className="text-[11px] font-semibold tracking-[0.2em] text-[var(--tt-accent-text)] uppercase">
              Track, prove, repeat
            </span>
            <h1 className="font-sans text-4xl sm:text-5xl lg:text-[54px] font-medium leading-[1.08] tracking-[0.03em] text-[var(--tt-text-strong)]">
              Task
              <br />
              Tracker
            </h1>
            <p className="text-sm sm:text-base text-[var(--tt-text-muted)] pt-1">
              Show up every day. Finish what you start.
            </p>
          </div>

          {/* Round Streak Medallion (176px) */}
          <div className="relative w-[176px] h-[176px] intro-medallion my-2">
            {/* Orbiting dots: 10s linear loop, hidden on mobile */}
            <div className="intro-orbit-ring absolute -inset-3.5 pointer-events-none hidden md:block">
              <div className="absolute top-0 left-1/2 -translate-x-1/2 w-2 h-2 rounded-full bg-[var(--tt-accent)] shadow-[0_0_8px_var(--tt-accent)]" />
              <div className="absolute bottom-0 left-1/2 -translate-x-1/2 w-2 h-2 rounded-full bg-[var(--tt-text-strong)] shadow-[0_0_8px_var(--tt-text-muted)]" />
            </div>

            {/* Medallion Disc */}
            <div className="w-[176px] h-[176px] rounded-full bg-[var(--tt-card)] border border-[var(--tt-border-auth)] shadow-2xl flex flex-col items-center justify-center p-3 select-none">
              {/* 5 by 4 Grid of Small Rounded Squares */}
              <div className="grid grid-cols-5 gap-1.5 p-1">
                {Array.from({ length: 20 }).map((_, idx) => {
                  const isToday = idx === 19;
                  return (
                    <div
                      key={idx}
                      className={`w-3.5 h-3.5 rounded-[3px] transition-all ${
                        isToday
                          ? 'bg-[var(--tt-surface)] intro-today-cell'
                          : 'bg-[var(--tt-surface)] intro-streak-cell'
                      }`}
                      style={{
                        ['--cell-idx' as string]: idx,
                      }}
                    />
                  );
                })}
              </div>
              <span className="text-[10px] text-[var(--tt-text-muted)] tracking-wider uppercase font-medium mt-2">
                365 day streak
              </span>
            </div>
          </div>
        </div>

        {/* 2. Middle Column: Task Cards & Daily Submission */}
        <div className="flex flex-col gap-3 w-full max-w-[280px]">
          {/* Task 1 */}
          <div className="intro-task-card intro-task-1 bg-[var(--tt-card)] border border-[var(--tt-border-auth)] rounded-[10px] p-3.5 flex items-center justify-between shadow-lg">
            <div className="flex items-center gap-3">
              <div className="intro-check intro-check-1 w-5 h-5 rounded-full border border-[var(--tt-border-auth)] flex items-center justify-center transition-colors">
                <svg
                  className="w-3 h-3 stroke-[2.5]"
                  fill="none"
                  stroke="currentColor"
                  viewBox="0 0 24 24"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    d="M4.5 12.75l6 6 9-13.5"
                  />
                </svg>
              </div>
              <span className="text-xs font-medium text-[var(--tt-text-strong)]">
                Stand-up notes
              </span>
            </div>
            <span className="text-[10px] text-[var(--tt-text-muted)]">9:00 AM</span>
          </div>

          {/* Task 2 */}
          <div className="intro-task-card intro-task-2 bg-[var(--tt-card)] border border-[var(--tt-border-auth)] rounded-[10px] p-3.5 flex items-center justify-between shadow-lg">
            <div className="flex items-center gap-3">
              <div className="intro-check intro-check-2 w-5 h-5 rounded-full border border-[var(--tt-border-auth)] flex items-center justify-center transition-colors">
                <svg
                  className="w-3 h-3 stroke-[2.5]"
                  fill="none"
                  stroke="currentColor"
                  viewBox="0 0 24 24"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    d="M4.5 12.75l6 6 9-13.5"
                  />
                </svg>
              </div>
              <span className="text-xs font-medium text-[var(--tt-text-strong)]">
                Client follow-ups
              </span>
            </div>
            <span className="text-[10px] text-[var(--tt-text-muted)]">11:30 AM</span>
          </div>

          {/* Task 3 */}
          <div className="intro-task-card intro-task-3 bg-[var(--tt-card)] border border-[var(--tt-border-auth)] rounded-[10px] p-3.5 flex items-center justify-between shadow-lg">
            <div className="flex items-center gap-3">
              <div className="intro-check intro-check-3 w-5 h-5 rounded-full border border-[var(--tt-border-auth)] flex items-center justify-center transition-colors">
                <svg
                  className="w-3 h-3 stroke-[2.5]"
                  fill="none"
                  stroke="currentColor"
                  viewBox="0 0 24 24"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    d="M4.5 12.75l6 6 9-13.5"
                  />
                </svg>
              </div>
              <span className="text-xs font-medium text-[var(--tt-text-strong)]">
                Weekly report
              </span>
            </div>
            <span className="text-[10px] text-[var(--tt-text-muted)]">2:00 PM</span>
          </div>

          {/* Daily Submission Card */}
          <div className="intro-proof-card bg-[var(--tt-cta-bg)] text-[var(--tt-cta-text)] rounded-[10px] p-3 shadow-xl flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <div className="w-10 h-10 rounded-md bg-[var(--tt-card)] overflow-hidden flex items-center justify-center relative border border-[var(--tt-border-subtle)]">
                <svg
                  className="w-5 h-5 text-[var(--tt-text-muted)]"
                  fill="none"
                  stroke="currentColor"
                  viewBox="0 0 24 24"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth="1.5"
                    d="M9 12.75L11.25 15 15 9.75M21 12a9 9 0 11-18 0 9 9 0 0118 0z"
                  />
                </svg>
              </div>
              <div>
                <p className="text-[11px] font-semibold">
                  Daily submission
                </p>
                <p className="text-[9px] opacity-75">
                  Verified daily completion
                </p>
              </div>
            </div>
            <div className="intro-approved-badge flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#34D399]/20 border border-[#34D399]/40">
              <span className="w-1.5 h-1.5 rounded-full bg-[#34D399]" />
              <span className="text-[11px] font-bold text-[#34D399] tracking-wide">
                Approved
              </span>
            </div>
          </div>
        </div>

        {/* 3. Right Column: Login Card */}
        <div className="intro-login-card w-full max-w-[380px] bg-[var(--tt-card-auth)] backdrop-blur-[12px] border border-[var(--tt-border-auth)] border-t-2 border-t-[var(--tt-accent)] rounded-[18px] p-6 sm:p-7 shadow-[var(--tt-shadow-modal)] transition-all duration-300">
          {/* Header */}
          <div className="mb-6 space-y-1">
            <h2 className="font-serif text-3xl font-light text-[var(--tt-text-strong)] tracking-tight">
              Welcome back
            </h2>
            <p className="text-xs text-[var(--tt-text-muted)]">
              Log in to see today&apos;s tasks.
            </p>
          </div>

          {/* Form or 2FA Challenge */}
          {mfaChallenge ? (
            <form onSubmit={handleMfaSubmit} className="space-y-4">
              {errorMsg && (
                <p className="text-xs text-[var(--tt-accent)] flex items-center gap-1.5 p-2 rounded-lg bg-[#FF3B30]/10 border border-[#FF3B30]/30">
                  <span className="w-1.5 h-1.5 rounded-full bg-[var(--tt-accent)]" />
                  <span>{errorMsg}</span>
                </p>
              )}
              <p className="text-xs text-[var(--tt-text-muted)]">
                Enter the 6-digit verification code from your authenticator app to finish signing in.
              </p>
              <input
                type="text"
                inputMode="numeric"
                maxLength={6}
                autoFocus
                required
                value={mfaCode}
                onChange={(e) => setMfaCode(e.target.value.replace(/\D/g, ''))}
                placeholder="000000"
                aria-label="Two-factor authentication code"
                className="block w-full min-h-[44px] rounded-xl border border-[var(--tt-border-auth)] bg-[var(--tt-surface)] px-3.5 py-2.5 text-center font-mono text-base tracking-[0.35em] text-[var(--tt-text-strong)] focus:border-[var(--tt-accent)] focus:outline-none"
              />
              <button
                type="submit"
                disabled={submitting}
                className="w-full min-h-[44px] rounded-full bg-[var(--tt-cta-bg)] text-[var(--tt-cta-text)] text-xs font-semibold hover:bg-[var(--tt-cta-hover)] disabled:opacity-60 transition-all cursor-pointer"
              >
                {submitting ? 'Verifying...' : 'Verify & continue'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setMfaChallenge(null);
                  setMfaCode('');
                  setErrorMsg(null);
                  void supabase.auth.signOut({ scope: 'local' });
                }}
                className="w-full text-center text-[11px] text-[var(--tt-text-muted)] hover:text-[var(--tt-text-strong)] underline cursor-pointer"
              >
                Back to sign in
              </button>
            </form>
          ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            {errorMsg && (
              <p className="text-xs text-[var(--tt-accent)] flex items-center gap-1.5 p-2 rounded-lg bg-[#FF3B30]/10 border border-[#FF3B30]/30">
                <span className="w-1.5 h-1.5 rounded-full bg-[var(--tt-accent)]" />
                <span>{errorMsg}</span>
              </p>
            )}

            {/* Email Field */}
            <div>
              <label
                htmlFor="login-email"
                className="block text-xs font-medium text-[var(--tt-text-muted)] mb-1.5"
              >
                Email address
              </label>
              <input
                ref={emailInputRef}
                id="login-email"
                name="email"
                type="email"
                autoComplete="username"
                required
                spellCheck="false"
                enterKeyHint="next"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="name@example.com"
                className="block w-full min-h-[44px] rounded-xl border border-[var(--tt-border-auth)] bg-[var(--tt-surface)] px-3.5 py-2.5 text-xs text-[var(--tt-text-strong)] placeholder-[var(--tt-text-muted)]/50 shadow-xs focus:border-[var(--tt-accent)] focus:outline-none focus:ring-2 focus:ring-[#FF3B30]/40 focus:shadow-[0_0_12px_rgba(255,59,48,0.25)] transition-colors"
              />
            </div>

            {/* Password Field with Show/Hide Toggle and Forgot Password Link */}
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label
                  htmlFor="login-password"
                  className="block text-xs font-medium text-[var(--tt-text-muted)]"
                >
                  Password
                </label>
                <Link
                  href={
                    email.trim()
                      ? `/forgot-password?email=${encodeURIComponent(email.trim())}`
                      : '/forgot-password'
                  }
                  className="text-[11px] font-medium text-[var(--tt-accent-text)] hover:text-[var(--tt-accent)] hover:underline underline-offset-2 transition-colors"
                >
                  Forgot password?
                </Link>
              </div>
              <div className="relative">
                <input
                  id="login-password"
                  name="password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  required
                  enterKeyHint="done"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="block w-full min-h-[44px] rounded-xl border border-[var(--tt-border-auth)] bg-[var(--tt-surface)] px-3.5 py-2.5 pr-10 text-xs text-[var(--tt-text-strong)] placeholder-[var(--tt-text-muted)]/50 shadow-xs focus:border-[var(--tt-accent)] focus:outline-none focus:ring-2 focus:ring-[#FF3B30]/40 focus:shadow-[0_0_12px_rgba(255,59,48,0.25)] transition-colors"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 text-[var(--tt-text-muted)] hover:text-[var(--tt-text-strong)] focus:outline-none transition-colors cursor-pointer z-10"
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  title={showPassword ? 'Hide password' : 'Show password'}
                >
                  {showPassword ? (
                    <svg
                      className="w-4 h-4"
                      fill="none"
                      stroke="currentColor"
                      viewBox="0 0 24 24"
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
              </div>
            </div>

            {/* Silver "Log in" pill button */}
            <div className="pt-2">
              <button
                type="submit"
                disabled={submitting}
                className="w-full min-h-[44px] rounded-full bg-[var(--tt-cta-bg)] text-[var(--tt-cta-text)] text-xs font-semibold hover:bg-[var(--tt-cta-hover)] active:scale-[0.98] disabled:opacity-60 transition-all duration-150 shadow-md flex items-center justify-center gap-2 cursor-pointer"
              >
                {submitting ? (
                  <>
                    <span className="w-4 h-4 border-2 border-current/30 border-t-current rounded-full animate-spin" />
                    <span>Logging in...</span>
                  </>
                ) : (
                  <span>Log in</span>
                )}
              </button>
            </div>

            {/* Admin notice */}
            <div className="pt-1 text-center">
              <p className="text-xs text-[var(--tt-text-muted)]">
                No account? Ask your admin to add you.
              </p>
            </div>

            {/* Secured connection line */}
            <div className="pt-2 border-t border-[var(--tt-border-subtle)]">
              <SecuredLine />
            </div>

            {/* Replay intro text link */}
            <div className="pt-1 text-center">
              <button
                type="button"
                onClick={handleReplayIntro}
                className="text-[11px] text-[var(--tt-text-muted)] hover:text-[var(--tt-text-strong)] underline underline-offset-2 transition-colors cursor-pointer"
              >
                Replay intro
              </button>
            </div>
          </form>
          )}
        </div>
      </div>
    </div>
  );
}

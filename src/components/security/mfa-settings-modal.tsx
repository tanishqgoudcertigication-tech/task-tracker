'use client';

import React, { useEffect, useState } from 'react';
import { useAuth } from '@/context/auth-context';
import { supabase } from '@/lib/supabase';
import { Modal } from '@/components/ui/modal';
import { Button } from '@/components/ui/button';

const IDLE_STORAGE_PREFIX = 'tt_idle_lock_minutes_';
const IDLE_OPTIONS = [0, 15, 30, 60] as const;

interface MfaFactorSummary {
  id: string;
  friendlyName?: string;
  status: string;
}

function loadIdleMinutes(userId: string): number {
  if (typeof window === 'undefined' || !userId) return 0;
  try {
    const raw = Number(window.localStorage.getItem(`${IDLE_STORAGE_PREFIX}${userId}`) || 0);
    return IDLE_OPTIONS.includes(raw as (typeof IDLE_OPTIONS)[number]) ? raw : 0;
  } catch {
    return 0;
  }
}

function saveIdleMinutes(userId: string, minutes: number): void {
  if (typeof window === 'undefined' || !userId) return;
  try {
    window.localStorage.setItem(`${IDLE_STORAGE_PREFIX}${userId}`, String(minutes));
  } catch {
    // Ignore storage quota errors
  }
}

/**
 * Security & Sessions control inside DashboardShell user menu:
 * - TOTP 2FA setup & management (Supabase Auth MFA)
 * - Active session overview & remote sign-out
 * - Optional workstation idle auto-lock
 */
export function SecurityMenuButton() {
  const { user, profile, signOut } = useAuth();
  const [open, setOpen] = useState(false);
  const [idleMinutes, setIdleMinutes] = useState<number>(() =>
    user?.id ? loadIdleMinutes(user.id) : 0
  );

  // Run optional idle auto-lock watcher while user is signed in
  useEffect(() => {
    if (!user?.id || idleMinutes <= 0) return;

    const timeoutMs = idleMinutes * 60_000;
    let lastActivity = Date.now();
    const bump = () => {
      lastActivity = Date.now();
    };

    const events = ['mousemove', 'keydown', 'click', 'scroll', 'touchstart'];
    events.forEach((ev) => window.addEventListener(ev, bump, { passive: true }));
    const checker = setInterval(() => {
      if (Date.now() - lastActivity >= timeoutMs) {
        void signOut();
      }
    }, 30_000);

    return () => {
      events.forEach((ev) => window.removeEventListener(ev, bump));
      clearInterval(checker);
    };
  }, [user?.id, idleMinutes, signOut]);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="w-full text-left px-3 py-1.5 text-xs text-[var(--tt-text)] hover:bg-[var(--tt-surface)] rounded-lg flex items-center justify-between transition-colors cursor-pointer"
      >
        <span>Security &amp; 2FA</span>
        <svg className="w-3.5 h-3.5 text-[var(--tt-text-muted)]" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.75" d="M12 3l7 4v5c0 4.5-3 8.5-7 9-4-.5-7-4.5-7-9V7l7-4z" />
        </svg>
      </button>

      {open && (
        <SecuritySettingsModal
          onClose={() => setOpen(false)}
          idleMinutes={idleMinutes}
          onChangeIdleMinutes={(mins) => {
            setIdleMinutes(mins);
            if (user?.id) saveIdleMinutes(user.id, mins);
          }}
          roleLabel={profile?.role || 'teammate'}
        />
      )}
    </>
  );
}

interface SecuritySettingsModalProps {
  onClose: () => void;
  idleMinutes: number;
  onChangeIdleMinutes: (minutes: number) => void;
  roleLabel: string;
}

function SecuritySettingsModal({
  onClose,
  idleMinutes,
  onChangeIdleMinutes,
  roleLabel,
}: SecuritySettingsModalProps) {
  const { user, signOut } = useAuth();
  const [factors, setFactors] = useState<MfaFactorSummary[]>([]);
  const [aal, setAal] = useState<string>('aal1');
  const [sessionExpiry, setSessionExpiry] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [enrolling, setEnrolling] = useState<{
    factorId: string;
    qrCode: string;
    secret: string;
  } | null>(null);
  const [verifyCode, setVerifyCode] = useState('');
  const [busy, setBusy] = useState(false);

  const loadSecurityState = async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const [sessionRes, factorsRes, aalRes] = await Promise.all([
        supabase.auth.getSession(),
        supabase.auth.mfa.listFactors(),
        supabase.auth.mfa.getAuthenticatorAssuranceLevel(),
      ]);

      const exp = sessionRes.data.session?.expires_at;
      setSessionExpiry(
        exp ? new Date(exp * 1000).toLocaleString('en-IN') : null
      );
      setAal(aalRes.data?.currentLevel || 'aal1');
      const totpFactors = (factorsRes.data?.totp || []).map((f) => ({
        id: f.id,
        friendlyName: f.friendly_name,
        status: f.status,
      }));
      setFactors(totpFactors);
    } catch (err: unknown) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Could not load security settings.'
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    let active = true;
    async function init() {
      try {
        const [sessionRes, factorsRes, aalRes] = await Promise.all([
          supabase.auth.getSession(),
          supabase.auth.mfa.listFactors(),
          supabase.auth.mfa.getAuthenticatorAssuranceLevel(),
        ]);
        if (!active) return;
        const exp = sessionRes.data.session?.expires_at;
        setSessionExpiry(
          exp ? new Date(exp * 1000).toLocaleString('en-IN') : null
        );
        setAal(aalRes.data?.currentLevel || 'aal1');
        setFactors(
          (factorsRes.data?.totp || []).map((f) => ({
            id: f.id,
            friendlyName: f.friendly_name,
            status: f.status,
          }))
        );
      } catch (err: unknown) {
        if (!active) return;
        setErrorMsg(
          err instanceof Error ? err.message : 'Could not load security settings.'
        );
      } finally {
        if (active) setLoading(false);
      }
    }
    void init();
    return () => {
      active = false;
    };
  }, []);

  const handleEnrollStart = async () => {
    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const { data, error } = await supabase.auth.mfa.enroll({
        factorType: 'totp',
        friendlyName: 'Task Tracker Authenticator',
      });
      if (error || !data) throw error || new Error('Could not start 2FA enrollment.');
      setEnrolling({
        factorId: data.id,
        qrCode: data.totp.qr_code,
        secret: data.totp.secret,
      });
      setVerifyCode('');
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : '2FA setup failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyEnroll = async () => {
    if (!enrolling || verifyCode.trim().length !== 6) {
      setErrorMsg('Enter the 6-digit code from your authenticator app.');
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    try {
      const challenge = await supabase.auth.mfa.challenge({
        factorId: enrolling.factorId,
      });
      if (challenge.error || !challenge.data) {
        throw challenge.error || new Error('Could not create MFA challenge.');
      }
      const verify = await supabase.auth.mfa.verify({
        factorId: enrolling.factorId,
        challengeId: challenge.data.id,
        code: verifyCode.trim(),
      });
      if (verify.error) throw verify.error;

      setEnrolling(null);
      setVerifyCode('');
      setStatusMsg('Two-factor authentication is now enabled.');
      await loadSecurityState();
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Invalid verification code.');
    } finally {
      setBusy(false);
    }
  };

  const handleDisableFactor = async (factorId: string) => {
    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const { error } = await supabase.auth.mfa.unenroll({ factorId });
      if (error) throw error;
      setStatusMsg('Authenticator factor removed.');
      await loadSecurityState();
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not remove 2FA.');
    } finally {
      setBusy(false);
    }
  };

  const handleSignOutOthers = async () => {
    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const { error } = await supabase.auth.signOut({ scope: 'others' });
      if (error) throw error;
      setStatusMsg('Signed out of all other devices.');
    } catch (err: unknown) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Could not sign out other devices.'
      );
    } finally {
      setBusy(false);
    }
  };

  const handleSignOutEverywhere = async () => {
    setBusy(true);
    setErrorMsg(null);
    try {
      await supabase.auth.signOut({ scope: 'global' });
    } finally {
      await signOut();
      onClose();
    }
  };

  return (
    <Modal
      isOpen
      onClose={onClose}
      eyebrow="ACCOUNT SECURITY"
      title="Security & Sessions"
      maxWidth="max-w-lg"
    >
      <div className="space-y-5 text-xs">
        {errorMsg && (
          <p role="alert" className="text-[var(--tt-accent)] bg-[#FF3B30]/10 border border-[#FF3B30]/30 rounded-lg p-2.5">
            {errorMsg}
          </p>
        )}
        {statusMsg && (
          <p role="status" className="text-[var(--tt-green)] bg-[#34C759]/10 border border-[#34C759]/30 rounded-lg p-2.5">
            {statusMsg}
          </p>
        )}

        {/* Active session info */}
        <div className="rounded-xl bg-[var(--tt-surface)] border border-[var(--tt-border-subtle)] p-3.5 space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-[var(--tt-text-strong)]">Current Session</span>
            <span className="font-mono text-[10px] uppercase px-2 py-0.5 rounded-full border border-[var(--tt-border)] text-[var(--tt-text-muted)]">
              {aal}
            </span>
          </div>
          <p className="text-[var(--tt-text-muted)]">
            {user?.email} · <span className="capitalize">{roleLabel}</span>
          </p>
          {sessionExpiry && (
            <p className="text-[11px] text-[var(--tt-text-muted)]">
              Token expires: {sessionExpiry}
            </p>
          )}
          <div className="flex flex-wrap gap-2 pt-2">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={busy}
              onClick={() => void handleSignOutOthers()}
            >
              Sign out other devices
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={busy}
              onClick={() => void handleSignOutEverywhere()}
            >
              Sign out everywhere
            </Button>
          </div>
        </div>

        {/* 2FA / TOTP */}
        <div className="rounded-xl bg-[var(--tt-surface)] border border-[var(--tt-border-subtle)] p-3.5 space-y-3">
          <div className="flex items-center justify-between">
            <div>
              <p className="font-semibold text-[var(--tt-text-strong)]">
                Two-Factor Authentication (TOTP)
              </p>
              <p className="text-[11px] text-[var(--tt-text-muted)]">
                Recommended for admin accounts using an authenticator app.
              </p>
            </div>
            {!loading && factors.length === 0 && !enrolling && (
              <Button
                type="button"
                variant="primary"
                size="sm"
                disabled={busy}
                onClick={() => void handleEnrollStart()}
              >
                Enable 2FA
              </Button>
            )}
          </div>

          {loading ? (
            <p className="text-[var(--tt-text-muted)]">Loading factors...</p>
          ) : factors.length > 0 ? (
            <ul className="space-y-2">
              {factors.map((f) => (
                <li
                  key={f.id}
                  className="flex items-center justify-between rounded-lg bg-[var(--tt-card)] border border-[var(--tt-border-subtle)] px-3 py-2"
                >
                  <div>
                    <p className="font-medium text-[var(--tt-text)]">
                      {f.friendlyName || 'Authenticator app'}
                    </p>
                    <p className="text-[10px] text-[var(--tt-text-muted)] capitalize">
                      {f.status}
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled={busy}
                    onClick={() => void handleDisableFactor(f.id)}
                  >
                    Remove
                  </Button>
                </li>
              ))}
            </ul>
          ) : enrolling ? (
            <div className="space-y-3 pt-1">
              <div className="flex flex-col sm:flex-row items-center gap-3">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={enrolling.qrCode}
                  alt="Scan this QR code in your authenticator app"
                  className="w-32 h-32 rounded-lg bg-white p-1.5 border border-[var(--tt-border)] shrink-0"
                />
                <div className="space-y-1.5 min-w-0">
                  <p className="text-[11px] text-[var(--tt-text-muted)]">
                    Scan with Google Authenticator, 1Password, or Authy, or enter this key manually:
                  </p>
                  <code className="block font-mono text-[10px] break-all bg-[var(--tt-card)] border border-[var(--tt-border)] rounded px-2 py-1 text-[var(--tt-text)]">
                    {enrolling.secret}
                  </code>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  value={verifyCode}
                  onChange={(e) => setVerifyCode(e.target.value.replace(/\D/g, ''))}
                  placeholder="6-digit code"
                  aria-label="6-digit authenticator verification code"
                  className="flex-1 rounded-lg border border-[var(--tt-border)] bg-[var(--tt-card)] px-3 py-2 text-xs font-mono tracking-widest text-[var(--tt-text)] focus:border-[var(--tt-accent)] focus:outline-none"
                />
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  disabled={busy}
                  onClick={() => void handleVerifyEnroll()}
                >
                  Verify
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={busy}
                  onClick={() => {
                    setEnrolling(null);
                    setVerifyCode('');
                  }}
                >
                  Cancel
                </Button>
              </div>
            </div>
          ) : (
            <p className="text-[11px] text-[var(--tt-text-muted)]">
              2FA is currently off for this account.
            </p>
          )}
        </div>

        {/* Optional Idle Lock */}
        <div className="rounded-xl bg-[var(--tt-surface)] border border-[var(--tt-border-subtle)] p-3.5 space-y-2">
          <p className="font-semibold text-[var(--tt-text-strong)]">
            Idle Auto-Lock (Shared Workstations)
          </p>
          <div className="grid grid-cols-4 gap-1.5">
            {IDLE_OPTIONS.map((mins) => (
              <button
                key={mins}
                type="button"
                onClick={() => onChangeIdleMinutes(mins)}
                className={`px-2 py-1.5 rounded-lg text-[11px] font-medium border transition-colors cursor-pointer ${
                  idleMinutes === mins
                    ? 'bg-[var(--tt-pill-active-bg)] text-[var(--tt-pill-active-text)] border-[var(--tt-accent)]/40'
                    : 'bg-[var(--tt-card)] text-[var(--tt-text-muted)] border-[var(--tt-border-subtle)] hover:text-[var(--tt-text)]'
                }`}
              >
                {mins === 0 ? 'Off' : `${mins}m`}
              </button>
            ))}
          </div>
        </div>

        <div className="flex justify-end">
          <Button type="button" variant="secondary" size="sm" onClick={onClose}>
            Done
          </Button>
        </div>
      </div>
    </Modal>
  );
}

'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useSettings } from '@/context/settings-context';
import { Button } from '@/components/ui/button';

/**
 * Lightweight first-login onboarding prompt shown only when a user has not yet
 * completed their profile setup (display name is blank or still equals their email).
 */
export function ProfileOnboardingCard() {
  const { needsOnboarding, settings, updateSettings } = useSettings();
  const [name, setName] = useState(settings.profile.displayName);
  const [handle, setHandle] = useState(settings.profile.handle);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!needsOnboarding) return null;

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setError('Please enter your display name.');
      return;
    }
    setSaving(true);
    setError(null);
    const res = await updateSettings({
      profile: {
        displayName: name.trim(),
        handle: handle.trim(),
        onboardingCompleted: true,
      },
    });
    if (!res.ok) setError(res.error || 'Could not save profile.');
    setSaving(false);
  };

  const handleDismiss = async () => {
    setSaving(true);
    await updateSettings({ profile: { onboardingCompleted: true } });
    setSaving(false);
  };

  return (
    <div className="mb-6 rounded-2xl border border-[var(--tt-accent)]/30 bg-[var(--tt-card)] p-4 sm:p-5 shadow-[var(--tt-shadow-card)]">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-3">
        <div>
          <p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-[var(--tt-accent-text)]">
            Welcome — Complete Your Profile
          </p>
          <p className="text-xs text-[var(--tt-text-muted)] mt-0.5">
            Set your display name and optional @handle so teammates recognize you in tasks and chat.
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <Link
            href="/settings"
            className="text-xs font-medium text-[var(--tt-text-muted)] hover:text-[var(--tt-text)] underline underline-offset-2"
          >
            Full settings
          </Link>
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleDismiss()}
            className="text-xs text-[var(--tt-text-muted)] hover:text-[var(--tt-text)] px-2 py-1 rounded-lg hover:bg-[var(--tt-surface)] cursor-pointer"
          >
            Skip
          </button>
        </div>
      </div>

      <form onSubmit={handleSave} className="flex flex-col sm:flex-row gap-2.5">
        <input
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Your display name"
          aria-label="Display name"
          className="flex-1 rounded-xl border border-[var(--tt-border)] bg-[var(--tt-surface)] px-3 py-2 text-xs text-[var(--tt-text)] focus:border-[var(--tt-accent)] focus:outline-none"
        />
        <input
          type="text"
          value={handle}
          onChange={(e) => setHandle(e.target.value)}
          placeholder="@handle (optional)"
          aria-label="Mention handle"
          className="sm:w-44 rounded-xl border border-[var(--tt-border)] bg-[var(--tt-surface)] px-3 py-2 text-xs text-[var(--tt-text)] focus:border-[var(--tt-accent)] focus:outline-none"
        />
        <Button type="submit" variant="primary" size="sm" disabled={saving}>
          {saving ? 'Saving...' : 'Save profile'}
        </Button>
      </form>
      {error && (
        <p role="alert" className="text-[11px] text-[var(--tt-accent)] mt-2">
          {error}
        </p>
      )}
    </div>
  );
}

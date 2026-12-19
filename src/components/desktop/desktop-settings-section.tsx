'use client';

import React, { useEffect, useState } from 'react';
import {
  getDesktopInfo,
  isTauriDesktop,
  setDesktopAutostart,
  type DesktopInfo,
} from '@/lib/desktop';

/**
 * Windows desktop settings shown inside the user dropdown menu ONLY in Tauri 2.
 */
export function DesktopSettingsSection() {
  const [info, setInfo] = useState<DesktopInfo | null>(null);
  const [savingStartup, setSavingStartup] = useState(false);

  useEffect(() => {
    if (!isTauriDesktop()) return;
    let active = true;
    let unlisten: (() => void) | null = null;

    void getDesktopInfo().then((data) => {
      if (active && data) setInfo(data);
    });

    void import('@tauri-apps/api/event').then(async ({ listen }) => {
      const fn = await listen<boolean>('desktop://autostart-changed', (event) => {
        if (!active) return;
        setInfo((prev) =>
          prev ? { ...prev, autostartEnabled: Boolean(event.payload) } : prev
        );
      });
      if (active) unlisten = fn;
      else fn();
    });

    return () => {
      active = false;
      unlisten?.();
    };
  }, []);

  if (!info) return null;

  const handleToggleStartup = async () => {
    setSavingStartup(true);
    const next = !info.autostartEnabled;
    const updated = await setDesktopAutostart(next);
    if (updated !== null) {
      setInfo((prev) => (prev ? { ...prev, autostartEnabled: updated } : prev));
    }
    setSavingStartup(false);
  };

  return (
    <div className="px-2 py-2 border-b border-[var(--tt-border-subtle)] mb-1 space-y-1.5">
      <div className="flex items-center justify-between px-1">
        <span className="text-[10px] font-semibold uppercase tracking-wider text-[var(--tt-text-muted)]">
          Desktop
        </span>
        <span className="text-[10px] font-mono text-[var(--tt-text-muted)]">
          v{info.version}
        </span>
      </div>

      <button
        type="button"
        role="switch"
        aria-checked={info.autostartEnabled}
        disabled={savingStartup}
        onClick={() => void handleToggleStartup()}
        className="w-full text-left px-2 py-1.5 text-xs text-[var(--tt-text)] hover:bg-[var(--tt-surface)] rounded-lg flex items-center justify-between transition-colors cursor-pointer disabled:opacity-60"
      >
        <span>Launch at startup</span>
        <span
          className={`text-[10px] font-semibold px-1.5 py-0.5 rounded-full border ${
            info.autostartEnabled
              ? 'text-[var(--tt-green)] bg-[#34C759]/10 border-[#34C759]/30'
              : 'text-[var(--tt-text-muted)] bg-[var(--tt-surface)] border-[var(--tt-border)]'
          }`}
        >
          {savingStartup ? '...' : info.autostartEnabled ? 'On' : 'Off'}
        </span>
      </button>

      <button
        type="button"
        onClick={() => window.dispatchEvent(new Event('tt-desktop-check-updates'))}
        className="w-full text-left px-2 py-1.5 text-xs text-[var(--tt-text)] hover:bg-[var(--tt-surface)] rounded-lg flex items-center justify-between transition-colors cursor-pointer"
      >
        <span>Check for updates</span>
        <svg className="w-3.5 h-3.5 text-[var(--tt-text-muted)]" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.75" d="M16.023 9.348h4.992v-.001M2.985 19.644v-4.992m0 0h4.992m-4.993 0l3.181 3.183a8.25 8.25 0 0013.803-3.7M4.031 9.865a8.25 8.25 0 0113.803-3.7l3.181 3.182m0-4.991v4.99" />
        </svg>
      </button>
    </div>
  );
}

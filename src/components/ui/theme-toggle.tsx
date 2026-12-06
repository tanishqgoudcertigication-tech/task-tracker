'use client';

import React from 'react';
import { ThemePreference, useTheme } from '@/context/theme-context';

interface ThemeToggleProps {
  className?: string;
}

/**
 * Compact two-state toggle button. Uses CSS `.if-dark` / `.if-light`
 * branching so the correct icon and screen-reader label render immediately
 * without waiting for JS hydration.
 */
export function ThemeToggle({ className = '' }: ThemeToggleProps) {
  const { toggleTheme } = useTheme();

  return (
    <button
      type="button"
      onClick={toggleTheme}
      title="Toggle color theme"
      className={`w-8 h-8 rounded-full bg-[var(--tt-surface)] border border-[var(--tt-border)] text-[var(--tt-text-muted)] hover:text-[var(--tt-text)] hover:border-[var(--tt-border-hover)] flex items-center justify-center transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--tt-accent)] ${className}`}
    >
      {/* Shown when active theme is dark -> action switches to light */}
      <span className="if-dark items-center justify-center">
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
            strokeWidth="1.75"
            d="M12 3v2.25m6.364.386l-1.591 1.591M21 12h-2.25m-.386 6.364l-1.591-1.591M12 18.75V21m-4.773-4.227l-1.591 1.591M5.25 12H3m4.227-4.773L5.636 5.636M15.75 12a3.75 3.75 0 11-7.5 0 3.75 3.75 0 017.5 0z"
          />
        </svg>
        <span className="sr-only">Switch to light theme</span>
      </span>

      {/* Shown when active theme is light -> action switches to dark */}
      <span className="if-light items-center justify-center">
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
            strokeWidth="1.75"
            d="M21.752 15.002A9.718 9.718 0 0118 15.75c-5.385 0-9.75-4.365-9.75-9.75 0-1.33.266-2.597.748-3.752A9.753 9.753 0 003 11.25C3 16.635 7.365 21 12.75 21a9.753 9.753 0 009.002-5.998z"
          />
        </svg>
        <span className="sr-only">Switch to dark theme</span>
      </span>
    </button>
  );
}

/**
 * Three-state preference selector (System / Light / Dark) for settings menus.
 */
export function ThemeSelector() {
  const { preference, systemScheme, setTheme } = useTheme();

  const options: { value: ThemePreference; label: string }[] = [
    { value: 'system', label: 'System' },
    { value: 'light', label: 'Light' },
    { value: 'dark', label: 'Dark' },
  ];

  return (
    <div className="px-2 py-2 border-b border-[var(--tt-border-subtle)] mb-1 space-y-1.5">
      <div className="flex items-center justify-between px-1">
        <span className="text-[10px] font-semibold uppercase tracking-wider text-[var(--tt-text-muted)]">
          Theme
        </span>
        {preference === 'system' && (
          <span className="text-[10px] text-[var(--tt-text-muted)] capitalize">
            Auto ({systemScheme})
          </span>
        )}
      </div>
      <div
        role="radiogroup"
        aria-label="Color theme"
        className="grid grid-cols-3 gap-1 p-1 rounded-lg bg-[var(--tt-surface)] border border-[var(--tt-border-subtle)]"
      >
        {options.map((opt) => {
          const isSelected = preference === opt.value;
          return (
            <button
              key={opt.value}
              type="button"
              role="radio"
              aria-checked={isSelected}
              onClick={() => setTheme(opt.value)}
              className={`px-2 py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer ${
                isSelected
                  ? 'bg-[var(--tt-pill-active-bg)] text-[var(--tt-pill-active-text)] shadow-xs'
                  : 'text-[var(--tt-text-muted)] hover:text-[var(--tt-text)]'
              }`}
            >
              {opt.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

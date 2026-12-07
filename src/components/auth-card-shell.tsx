'use client';

import React from 'react';
import Link from 'next/link';
import { ThemeToggle } from '@/components/ui/theme-toggle';
import { SecuredLine } from '@/components/ui/secured-line';

interface AuthCardShellProps {
  eyebrow?: string;
  title: string;
  subtitle: string;
  children: React.ReactNode;
}

export function AuthCardShell({
  eyebrow = 'Account Recovery',
  title,
  subtitle,
  children,
}: AuthCardShellProps) {
  return (
    <div className="relative w-full min-h-screen bg-[var(--tt-bg-intro)] text-[var(--tt-text)] overflow-x-hidden flex items-center justify-center p-4 sm:p-6 lg:p-12 selection:bg-[#FF3B30]/30 selection:text-[var(--tt-text-strong)] transition-colors duration-200">
      {/* Background Hexagon Pattern */}
      <svg
        className="absolute inset-0 w-full h-full pointer-events-none opacity-45"
        aria-hidden="true"
      >
        <defs>
          <pattern
            id="auth-hex-pattern"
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
        <rect width="100%" height="100%" fill="url(#auth-hex-pattern)" />
      </svg>

      {/* Soft Signal Red Glow */}
      <div
        className="absolute -top-32 -right-32 w-[600px] h-[600px] rounded-full bg-[#FF3B30]/[0.06] blur-[140px] pointer-events-none"
        aria-hidden="true"
      />

      <main className="relative z-10 w-full max-w-[420px] space-y-5">
        {/* Brand Header */}
        <div className="flex items-center justify-between px-1 gap-3">
          <Link
            href="/login"
            className="inline-flex items-center gap-2.5 group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--tt-accent)] rounded-full pr-2"
          >
            <div className="w-8 h-8 rounded-full bg-[var(--tt-card)] border border-[var(--tt-border-auth)] flex items-center justify-center font-bold text-xs text-[var(--tt-text)] group-hover:border-[var(--tt-accent)] transition-colors relative">
              <span className="text-[var(--tt-accent)]">T</span>
              <span>T</span>
              <span className="w-1.5 h-1.5 rounded-full bg-[var(--tt-accent)] absolute -top-0.5 -right-0.5 shadow-[0_0_6px_var(--tt-accent)]" />
            </div>
            <span className="text-sm font-medium tracking-tight text-[var(--tt-text-strong)] group-hover:text-[var(--tt-text)] transition-colors">
              Task Tracker
            </span>
          </Link>

          <div className="flex items-center gap-2.5">
            <ThemeToggle />
            <Link
              href="/login"
              className="text-xs text-[var(--tt-text-muted)] hover:text-[var(--tt-text-strong)] transition-colors"
            >
              ← Back to login
            </Link>
          </div>
        </div>

        {/* Auth Card */}
        <section
          aria-labelledby="auth-card-heading"
          className="w-full bg-[var(--tt-card-auth)] backdrop-blur-[12px] border border-[var(--tt-border-auth)] border-t-2 border-t-[var(--tt-accent)] rounded-[18px] p-6 sm:p-7 shadow-[var(--tt-shadow-modal)]"
        >
          <div className="mb-6 space-y-1.5">
            <span className="text-[10px] font-semibold tracking-[0.2em] text-[var(--tt-accent-text)] uppercase block">
              {eyebrow}
            </span>
            <h1
              id="auth-card-heading"
              className="font-serif text-3xl font-light text-[var(--tt-text-strong)] tracking-tight"
            >
              {title}
            </h1>
            <p className="text-xs text-[var(--tt-text-muted)] leading-relaxed">{subtitle}</p>
          </div>

          {children}

          <div className="mt-5 pt-3 border-t border-[var(--tt-border-subtle)]">
            <SecuredLine />
          </div>
        </section>
      </main>
    </div>
  );
}

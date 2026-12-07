'use client';

import React, { useEffect } from 'react';
import Link from 'next/link';

export default function AppError({
  error,
  retry,
}: {
  error: unknown;
  retry: () => void;
}) {
  useEffect(() => {
    console.error('Route error caught by boundary:', error);
  }, [error]);

  const message =
    error instanceof Error && error.message
      ? error.message
      : 'An unexpected error occurred while loading this page.';

  return (
    <div className="min-h-screen bg-[var(--tt-bg)] text-[var(--tt-text)] flex items-center justify-center p-6">
      <div className="max-w-md w-full rounded-2xl bg-[var(--tt-card)] border border-[var(--tt-border)] shadow-[var(--tt-shadow-modal)] p-6 text-center space-y-4">
        <div className="w-11 h-11 rounded-full bg-[#FF3B30]/15 border border-[#FF3B30]/35 text-[var(--tt-accent)] flex items-center justify-center mx-auto">
          <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth="2"
              d="M12 9v3.75m9-.75a9 9 0 11-18 0 9 9 0 0118 0zm-9 3.75h.008v.008H12v-.008z"
            />
          </svg>
        </div>
        <div className="space-y-1.5">
          <h1 className="font-serif text-2xl font-light text-[var(--tt-text-strong)]">
            Something went wrong
          </h1>
          <p className="text-xs text-[var(--tt-text-muted)] leading-relaxed">
            {message}
          </p>
        </div>
        <div className="flex items-center justify-center gap-3 pt-2">
          <button
            type="button"
            onClick={() => retry()}
            className="px-4 py-2 rounded-xl bg-[var(--tt-accent)] hover:bg-[var(--tt-accent-hover)] text-white text-xs font-semibold transition-colors cursor-pointer"
          >
            Try again
          </button>
          <Link
            href="/login"
            className="px-4 py-2 rounded-xl bg-[var(--tt-surface)] border border-[var(--tt-border)] text-xs font-medium text-[var(--tt-text)] hover:border-[var(--tt-border-hover)] transition-colors"
          >
            Back to login
          </Link>
        </div>
      </div>
    </div>
  );
}

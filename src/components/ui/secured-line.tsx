'use client';

import React from 'react';

interface SecuredLineProps {
  label?: string;
  className?: string;
}

/**
 * Displays a concise transport and access security notice across auth and workspace views.
 */
export function SecuredLine({
  label = 'Secured with encrypted HTTPS & role-protected access',
  className = '',
}: SecuredLineProps) {
  return (
    <div
      className={`flex items-center justify-center gap-1.5 text-[11px] text-[var(--tt-text-muted)] ${className}`}
    >
      <svg
        className="w-3.5 h-3.5 text-[var(--tt-green)] shrink-0"
        fill="none"
        stroke="currentColor"
        viewBox="0 0 24 24"
        aria-hidden="true"
      >
        <path
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth="2"
          d="M16.5 10.5V6.75a4.5 4.5 0 10-9 0v3.75m-.75 11.25h10.5a2.25 2.25 0 002.25-2.25v-6.75a2.25 2.25 0 00-2.25-2.25H6.75a2.25 2.25 0 00-2.25 2.25v6.75a2.25 2.25 0 002.25 2.25z"
        />
      </svg>
      <span>{label}</span>
    </div>
  );
}

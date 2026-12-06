'use client';

import React, { ReactNode } from 'react';

interface EmptyStateProps {
  title: string;
  description?: string;
  icon?: ReactNode;
  action?: ReactNode;
  className?: string;
}

export function EmptyState({
  title,
  description,
  icon,
  action,
  className = '',
}: EmptyStateProps) {
  return (
    <div
      className={`py-12 px-4 text-center flex flex-col items-center justify-center space-y-3 ${className}`}
    >
      {icon ? (
        <div className="w-12 h-12 rounded-full border border-[var(--tt-border-subtle)] bg-[var(--tt-surface)] flex items-center justify-center text-[var(--tt-text-muted)] mb-1">
          {icon}
        </div>
      ) : (
        <div className="w-10 h-10 rounded-full border border-[var(--tt-border-subtle)] bg-[var(--tt-surface)] flex items-center justify-center text-[var(--tt-text-muted)] mb-1">
          <svg className="w-5 h-5 opacity-60" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.5" d="M20 12H4" />
          </svg>
        </div>
      )}
      <h4 className="font-serif text-xl font-light text-[var(--tt-text)] tracking-tight">
        {title}
      </h4>
      {description && (
        <p className="text-xs text-[var(--tt-text-muted)] max-w-sm leading-relaxed">
          {description}
        </p>
      )}
      {action && <div className="pt-2">{action}</div>}
    </div>
  );
}

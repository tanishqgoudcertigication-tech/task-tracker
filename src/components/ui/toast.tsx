'use client';

import React from 'react';

export interface ToastProps {
  type?: 'success' | 'error' | 'info' | 'pending';
  message: string;
  onDismiss?: () => void;
  className?: string;
}

export function Toast({
  type = 'info',
  message,
  onDismiss,
  className = '',
}: ToastProps) {
  let styles = '';
  let role = 'status';

  if (type === 'success') {
    styles = 'bg-[#34C759]/15 border-[#34C759]/35 text-[var(--tt-text)]';
  } else if (type === 'error') {
    styles = 'bg-[#FF3B30]/15 border-[#FF3B30]/35 text-[var(--tt-text)]';
    role = 'alert';
  } else if (type === 'pending') {
    styles = 'bg-[#FFB020]/15 border-[#FFB020]/35 text-[var(--tt-text)]';
  } else {
    styles = 'bg-[var(--tt-surface)] border-[var(--tt-border-subtle)] text-[var(--tt-text)]';
  }

  return (
    <div
      role={role}
      className={`p-3.5 rounded-xl border text-xs leading-relaxed flex items-center justify-between gap-3 shadow-md animate-toast-in ${styles} ${className}`}
    >
      <div className="flex items-center gap-2.5">
        {type === 'success' && (
          <span className="w-1.5 h-1.5 rounded-full bg-[var(--tt-green)] shadow-[0_0_6px_var(--tt-green)] shrink-0" />
        )}
        {type === 'error' && (
          <span className="w-1.5 h-1.5 rounded-full bg-[var(--tt-accent)] shadow-[0_0_6px_var(--tt-accent)] shrink-0" />
        )}
        {type === 'pending' && (
          <span className="w-1.5 h-1.5 rounded-full bg-[var(--tt-amber)] shadow-[0_0_6px_var(--tt-amber)] shrink-0" />
        )}
        <span>{message}</span>
      </div>
      {onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          className="text-[var(--tt-text-muted)] hover:text-[var(--tt-text)] p-1 text-sm leading-none cursor-pointer"
          aria-label="Dismiss alert"
        >
          ✕
        </button>
      )}
    </div>
  );
}

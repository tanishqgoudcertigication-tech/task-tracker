'use client';

import React, { forwardRef, ButtonHTMLAttributes } from 'react';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'danger' | 'icon' | 'pill';
  size?: 'sm' | 'md' | 'lg' | 'icon';
  loading?: boolean;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  (
    {
      variant = 'primary',
      size = 'md',
      loading = false,
      disabled,
      className = '',
      children,
      ...props
    },
    ref
  ) => {
    const baseStyles =
      'inline-flex items-center justify-center font-medium transition-all duration-150 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--tt-accent)] cursor-pointer disabled:opacity-50 disabled:pointer-events-none disabled:active:scale-100 select-none';

    let variantStyles = '';
    if (variant === 'primary') {
      variantStyles =
        'bg-[var(--tt-accent)] text-white hover:bg-[var(--tt-accent-hover)] shadow-[0_0_15px_rgba(255,59,48,0.25)] hover:shadow-[0_0_20px_rgba(255,59,48,0.4)] border border-transparent';
    } else if (variant === 'secondary') {
      variantStyles =
        'bg-[var(--tt-surface)] text-[var(--tt-text)] border border-[var(--tt-border)] hover:bg-[var(--tt-surface-hover)] hover:border-[var(--tt-border-hover)] hover:text-[var(--tt-text-strong)]';
    } else if (variant === 'danger') {
      variantStyles =
        'bg-transparent text-[var(--tt-accent)] border border-[var(--tt-accent)] hover:bg-[#FF3B30]/15';
    } else if (variant === 'icon') {
      variantStyles =
        'w-10 h-10 min-w-10 min-h-10 rounded-full border border-[var(--tt-border)] bg-[var(--tt-surface)] text-[var(--tt-text)] hover:border-[var(--tt-accent)] hover:text-[var(--tt-accent)] group';
    } else if (variant === 'pill') {
      variantStyles =
        'bg-[var(--tt-surface)] text-[var(--tt-text-muted)] border border-[var(--tt-border)] hover:text-[var(--tt-text)] rounded-full';
    }

    let sizeStyles = '';
    if (variant !== 'icon') {
      if (size === 'sm') {
        sizeStyles = 'min-h-[34px] px-3.5 py-1 text-xs rounded-full gap-1.5';
      } else if (size === 'lg') {
        sizeStyles = 'min-h-[46px] px-6 py-2.5 text-sm rounded-full gap-2.5';
      } else {
        sizeStyles = 'min-h-[40px] px-4 py-2 text-xs rounded-full gap-2';
      }
    }

    return (
      <button
        ref={ref}
        disabled={disabled || loading}
        className={`${baseStyles} ${variantStyles} ${sizeStyles} ${className}`}
        {...props}
      >
        {loading ? (
          <>
            <div className="w-3.5 h-3.5 border-2 border-current border-t-transparent rounded-full animate-spin shrink-0" />
            {variant !== 'icon' && <span>Loading...</span>}
          </>
        ) : (
          children
        )}
      </button>
    );
  }
);

Button.displayName = 'Button';

'use client';

import React, { HTMLAttributes } from 'react';

export interface CardProps extends HTMLAttributes<HTMLDivElement> {
  stagger?: 1 | 2 | 3;
}

export function Card({
  stagger,
  className = '',
  children,
  ...props
}: CardProps) {
  const animClass =
    stagger === 1
      ? 'animate-fade-up-1'
      : stagger === 2
      ? 'animate-fade-up-2'
      : stagger === 3
      ? 'animate-fade-up-3'
      : '';

  return (
    <div
      className={`bg-[var(--tt-card)] rounded-[18px] border border-[var(--tt-border-subtle)] text-[var(--tt-text)] p-5 sm:p-6 shadow-[var(--tt-shadow-card)] hover:border-[var(--tt-border-hover)] hover:shadow-[var(--tt-shadow-card-hover)] transition-all duration-200 relative ${animClass} ${className}`}
      {...props}
    >
      {children}
    </div>
  );
}

'use client';

import React, { HTMLAttributes } from 'react';

export function Skeleton({
  className = '',
  ...props
}: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={`bg-[var(--tt-surface)] border border-[var(--tt-border-subtle)] rounded-xl animate-pulse ${className}`}
      {...props}
    />
  );
}

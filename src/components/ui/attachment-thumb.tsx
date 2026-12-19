'use client';

import React from 'react';
import { isPdfUrlOrPath } from '@/lib/photos';

interface AttachmentThumbProps {
  src: string;
  alt: string;
  mimeType?: string;
  name?: string;
  size?: number;
  className?: string;
}

/**
 * Renders either an image thumbnail or a crisp PDF badge tile depending on the attachment type.
 */
export function AttachmentThumb({
  src,
  alt,
  mimeType,
  name,
  size = 32,
  className = 'w-8 h-8 rounded object-cover',
}: AttachmentThumbProps) {
  const isPdf =
    mimeType === 'application/pdf' ||
    isPdfUrlOrPath(name) ||
    isPdfUrlOrPath(src);

  if (isPdf) {
    return (
      <span
        role="img"
        aria-label={alt}
        style={{ width: size, height: size }}
        className="inline-flex flex-col items-center justify-center rounded bg-[#FF3B30]/15 border border-[#FF3B30]/40 text-[#FF3B30] font-bold tracking-tight shrink-0 select-none"
      >
        <svg
          aria-hidden="true"
          className={size >= 40 ? 'w-4 h-4' : 'w-3 h-3'}
          fill="none"
          stroke="currentColor"
          viewBox="0 0 24 24"
        >
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth="1.8"
            d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z"
          />
          <polyline strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8" points="14 2 14 8 20 8" />
        </svg>
        <span className={size >= 40 ? 'text-[9px] leading-none mt-0.5' : 'text-[8px] leading-none'}>
          PDF
        </span>
      </span>
    );
  }

  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt={alt}
      width={size}
      height={size}
      loading="lazy"
      className={className}
    />
  );
}

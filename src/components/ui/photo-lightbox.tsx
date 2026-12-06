'use client';

import React from 'react';
import { Modal } from './modal';
import { Button } from './button';

interface PhotoLightboxProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string | null;
  imageUrl: string | null;
}

/**
 * Shared accessible modal for inspecting full-size assignment or completion photos.
 */
export function PhotoLightbox({
  open,
  onClose,
  title,
  subtitle,
  imageUrl,
}: PhotoLightboxProps) {
  return (
    <Modal isOpen={open} onClose={onClose} title={title} maxWidth="max-w-2xl">
      <div className="space-y-4">
        {subtitle && (
          <p className="text-xs text-[var(--tt-text-muted)]">{subtitle}</p>
        )}

        {imageUrl ? (
          <div className="rounded-xl overflow-hidden border border-[var(--tt-border-subtle)] bg-[var(--tt-surface)] flex items-center justify-center max-h-[70vh]">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={imageUrl}
              alt={title}
              width={900}
              height={600}
              className="max-h-[68vh] w-auto max-w-full object-contain"
            />
          </div>
        ) : (
          <div className="p-8 text-center text-xs text-[var(--tt-text-muted)] rounded-xl bg-[var(--tt-surface)] border border-[var(--tt-border-subtle)]">
            Photo could not be loaded.
          </div>
        )}

        <div className="flex justify-end">
          <Button type="button" variant="secondary" onClick={onClose}>
            Close
          </Button>
        </div>
      </div>
    </Modal>
  );
}

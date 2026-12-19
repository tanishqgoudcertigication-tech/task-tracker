'use client';

import React, { useState } from 'react';
import { isPdfUrlOrPath } from '@/lib/photos';
import { isTauriDesktop, openExternalUrl } from '@/lib/desktop';
import { AttachmentThumb } from './attachment-thumb';
import { Modal } from './modal';
import { Button } from './button';

interface PhotoLightboxProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string | null;
  imageUrl: string | null;
  imageUrls?: string[] | null;
}

/**
 * Shared accessible modal for inspecting single or multiple assignment/completion photos.
 */
export function PhotoLightbox({
  open,
  onClose,
  title,
  subtitle,
  imageUrl,
  imageUrls,
}: PhotoLightboxProps) {
  const gallery =
    Array.isArray(imageUrls) && imageUrls.length > 0
      ? imageUrls
      : imageUrl
        ? [imageUrl]
        : [];
  const [selectedUrl, setSelectedUrl] = useState<string | null>(null);

  const currentUrl =
    selectedUrl && gallery.includes(selectedUrl)
      ? selectedUrl
      : gallery[0] ?? null;
  const activeIdx = currentUrl ? Math.max(0, gallery.indexOf(currentUrl)) : 0;
  const isCurrentPdf = isPdfUrlOrPath(currentUrl);

  return (
    <Modal
      isOpen={open}
      onClose={() => {
        setSelectedUrl(null);
        onClose();
      }}
      title={title}
      maxWidth="max-w-2xl"
    >
      <div className="space-y-4">
        <div className="flex items-center justify-between gap-2">
          {subtitle ? (
            <p className="text-xs text-[var(--tt-text-muted)]">{subtitle}</p>
          ) : (
            <span />
          )}
          {gallery.length > 1 && (
            <span className="text-[11px] font-mono text-[var(--tt-text-muted)]">
              {activeIdx + 1} / {gallery.length}
            </span>
          )}
        </div>

        {currentUrl ? (
          isCurrentPdf ? (
            <div className="rounded-xl overflow-hidden border border-[var(--tt-border-subtle)] bg-[var(--tt-surface)]">
              <iframe
                src={currentUrl}
                title={title}
                className="w-full h-[63vh] bg-white"
              />
            </div>
          ) : (
            <div className="rounded-xl overflow-hidden border border-[var(--tt-border-subtle)] bg-[var(--tt-surface)] flex items-center justify-center max-h-[65vh]">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={currentUrl}
                alt={title}
                width={900}
                height={600}
                className="max-h-[63vh] w-auto max-w-full object-contain"
              />
            </div>
          )
        ) : (
          <div className="p-8 text-center text-xs text-[var(--tt-text-muted)] rounded-xl bg-[var(--tt-surface)] border border-[var(--tt-border-subtle)]">
            Attachment could not be loaded.
          </div>
        )}

        {gallery.length > 1 && (
          <div className="flex items-center gap-2 overflow-x-auto pb-1">
            {gallery.map((url, idx) => (
              <button
                key={url}
                type="button"
                onClick={() => setSelectedUrl(url)}
                aria-label={`View attachment ${idx + 1}`}
                className={`rounded-lg overflow-hidden border-2 shrink-0 cursor-pointer transition-all ${
                  idx === activeIdx
                    ? 'border-[var(--tt-accent)]'
                    : 'border-transparent opacity-70 hover:opacity-100'
                }`}
              >
                <AttachmentThumb
                  src={url}
                  alt={`${title} thumbnail ${idx + 1}`}
                  size={56}
                  className="w-14 h-14 object-cover bg-[var(--tt-surface)]"
                />
              </button>
            ))}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-end gap-2">
          {currentUrl && isCurrentPdf && (
            <a
              href={currentUrl}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(e) => {
                if (isTauriDesktop()) {
                  e.preventDefault();
                  void openExternalUrl(currentUrl);
                }
              }}
              className="px-3 py-1.5 rounded-lg border border-[var(--tt-border)] bg-[var(--tt-surface)] hover:border-[var(--tt-accent)] text-xs font-medium text-[var(--tt-text)] transition-colors mr-auto"
            >
              Open PDF ↗
            </a>
          )}
          {gallery.length > 1 && (
            <>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() =>
                  setSelectedUrl(gallery[(activeIdx - 1 + gallery.length) % gallery.length])
                }
              >
                ← Prev
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => setSelectedUrl(gallery[(activeIdx + 1) % gallery.length])}
              >
                Next →
              </Button>
            </>
          )}
          <Button
            type="button"
            variant="secondary"
            onClick={() => {
              setSelectedUrl(null);
              onClose();
            }}
          >
            Close
          </Button>
        </div>
      </div>
    </Modal>
  );
}

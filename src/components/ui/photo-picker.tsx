'use client';

import React, { useId, useRef, useState } from 'react';
import { validatePhotoFile } from '@/lib/photos';

interface PhotoPickerProps {
  label: string;
  hint?: string;
  previewUrl: string | null;
  fileName?: string | null;
  disabled?: boolean;
  onSelect: (file: File, previewObjectUrl: string) => void;
  onRemove: () => void;
  compact?: boolean;
}

/**
 * Accessible image upload control with client-side type/size validation,
 * live preview thumbnail, and clear remove control.
 */
export function PhotoPicker({
  label,
  hint = 'JPG, PNG, WebP or GIF up to 5 MB',
  previewUrl,
  fileName,
  disabled = false,
  onSelect,
  onRemove,
  compact = false,
}: PhotoPickerProps) {
  const inputId = useId();
  const hintId = useId();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    setError(null);
    if (!file) return;

    const validationError = validatePhotoFile({ type: file.type, size: file.size });
    if (validationError) {
      setError(validationError);
      e.target.value = '';
      return;
    }

    const objectUrl = URL.createObjectURL(file);
    onSelect(file, objectUrl);
  };

  const handleClear = () => {
    setError(null);
    if (inputRef.current) {
      inputRef.current.value = '';
    }
    onRemove();
  };

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <label
          htmlFor={inputId}
          className="block text-xs font-medium text-[var(--tt-text-muted)]"
        >
          {label}
        </label>
        <span id={hintId} className="text-[11px] text-[var(--tt-text-muted)]/80">
          {hint}
        </span>
      </div>

      <input
        ref={inputRef}
        id={inputId}
        type="file"
        accept="image/jpeg,image/png,image/webp,image/gif"
        aria-describedby={hintId}
        disabled={disabled}
        onChange={handleChange}
        className="sr-only"
      />

      {previewUrl ? (
        <div
          className={`flex items-center justify-between gap-3 rounded-xl border border-[var(--tt-border)] bg-[var(--tt-surface)] ${
            compact ? 'p-2' : 'p-2.5'
          }`}
        >
          <div className="flex items-center gap-3 min-w-0">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={previewUrl}
              alt={fileName ? `Selected photo: ${fileName}` : label}
              width={48}
              height={48}
              className="w-12 h-12 rounded-lg object-cover border border-[var(--tt-border-subtle)] shrink-0 bg-[var(--tt-card)]"
            />
            <div className="min-w-0">
              <p className="text-xs font-medium text-[var(--tt-text)] truncate">
                {fileName || 'Photo attached'}
              </p>
              <label
                htmlFor={inputId}
                className="text-[11px] text-[var(--tt-accent)] hover:underline cursor-pointer"
              >
                Replace photo
              </label>
            </div>
          </div>

          <button
            type="button"
            disabled={disabled}
            onClick={handleClear}
            className="min-h-[32px] px-2.5 py-1 rounded-lg border border-[var(--tt-border)] bg-[var(--tt-card)] text-[11px] font-medium text-[var(--tt-text-muted)] hover:text-[var(--tt-accent)] hover:border-[var(--tt-accent)]/40 transition-colors cursor-pointer shrink-0"
          >
            Remove
          </button>
        </div>
      ) : (
        <label
          htmlFor={inputId}
          className={`flex items-center justify-center gap-2.5 rounded-xl border border-dashed border-[var(--tt-border)] hover:border-[var(--tt-accent)] bg-[var(--tt-surface)]/50 hover:bg-[var(--tt-surface)] transition-colors cursor-pointer text-xs text-[var(--tt-text-muted)] hover:text-[var(--tt-text)] ${
            compact ? 'min-h-[40px] px-3 py-2' : 'min-h-[44px] px-4 py-2.5'
          } ${disabled ? 'opacity-50 pointer-events-none' : ''}`}
        >
          <svg
            aria-hidden="true"
            className="w-4 h-4 shrink-0"
            fill="none"
            stroke="currentColor"
            viewBox="0 0 24 24"
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth="1.5"
              d="M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5m-13.5-9L12 3m0 0l4.5 4.5M12 3v13.5"
            />
          </svg>
          <span>{compact ? 'Attach completion photo (optional)' : 'Attach task photo (optional)'}</span>
        </label>
      )}

      {error && (
        <p role="alert" className="text-[11px] text-[var(--tt-accent)] font-medium">
          {error}
        </p>
      )}
    </div>
  );
}

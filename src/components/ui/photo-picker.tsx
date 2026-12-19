'use client';

import React, { useId, useRef, useState } from 'react';
import {
  extractFilesFromDrop,
  extractFilesFromFileList,
  MAX_MULTI_PHOTOS,
  partitionValidPhotoFiles,
  type ExtractedFileItem,
} from '@/lib/file-upload';
import { normalizeAttachmentMimeType } from '@/lib/photos';
import { isTauriDesktop, pickNativeAttachmentFiles } from '@/lib/desktop';
import { AttachmentThumb } from './attachment-thumb';

export interface SelectedPhotoAttachment {
  id: string;
  file?: File;
  previewUrl: string;
  name: string;
  relativePath?: string;
  mimeType?: string;
}

interface PhotoPickerProps {
  label: string;
  hint?: string;
  previewUrl?: string | null;
  fileName?: string | null;
  disabled?: boolean;
  onSelect?: (file: File, previewObjectUrl: string) => void;
  onRemove?: () => void;
  compact?: boolean;
  // Multi-file & folder upload support
  multiple?: boolean;
  maxFiles?: number;
  attachments?: SelectedPhotoAttachment[];
  onSelectFiles?: (items: SelectedPhotoAttachment[]) => void;
  onRemoveItem?: (id: string) => void;
  onClearAll?: () => void;
}

function makeAttachmentId(name: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `att-${crypto.randomUUID().slice(0, 8)}`;
  }
  return `att-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}-${name.slice(0, 8)}`;
}

/**
 * Accessible multi-file and folder image upload control with drag-and-drop,
 * client-side validation, preview thumbnails, and remove controls.
 */
export function PhotoPicker({
  label,
  hint = `JPG, PNG, WebP, GIF or PDF up to 5 MB · up to ${MAX_MULTI_PHOTOS} files or folder`,
  previewUrl = null,
  fileName = null,
  disabled = false,
  onSelect,
  onRemove,
  compact = false,
  multiple = false,
  maxFiles = MAX_MULTI_PHOTOS,
  attachments,
  onSelectFiles,
  onRemoveItem,
  onClearAll,
}: PhotoPickerProps) {
  const fileInputId = useId();
  const folderInputId = useId();
  const hintId = useId();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const isMultiMode = Boolean(multiple || onSelectFiles || attachments);

  const activeItems: SelectedPhotoAttachment[] = isMultiMode
    ? attachments || []
    : previewUrl
      ? [
          {
            id: 'single-photo',
            previewUrl,
            name: fileName || 'Photo attached',
          },
        ]
      : [];

  const remainingCapacity = isMultiMode
    ? Math.max(0, maxFiles - activeItems.length)
    : 1;

  const processExtractedFiles = (extracted: ExtractedFileItem[]) => {
    setError(null);
    setNotice(null);
    if (extracted.length === 0) return;

    const effectiveCap = isMultiMode ? Math.max(0, remainingCapacity) : 1;
    if (isMultiMode && effectiveCap === 0) {
      setError(`Maximum of ${maxFiles} photos reached. Remove one to add more.`);
      return;
    }

    const result = partitionValidPhotoFiles(extracted, effectiveCap);

    if (result.accepted.length === 0) {
      const firstRejected = result.rejected[0];
      setError(
        firstRejected
          ? `${firstRejected.name}: ${firstRejected.reason}`
          : 'No supported image or PDF files (JPG, PNG, WebP, GIF, PDF up to 5 MB) were found.'
      );
      return;
    }

    const notes: string[] = [];
    if (result.rejected.length > 0) {
      notes.push(
        `Skipped ${result.rejected.length} invalid or oversized ${
          result.rejected.length === 1 ? 'file' : 'files'
        }`
      );
    }
    if (result.truncatedCount > 0) {
      notes.push(
        `kept first ${result.accepted.length} (max ${maxFiles})`
      );
    }
    if (notes.length > 0) {
      setNotice(notes.join(' · '));
    }

    if (isMultiMode && onSelectFiles) {
      const newItems: SelectedPhotoAttachment[] = result.accepted.map((item) => ({
        id: makeAttachmentId(item.file.name),
        file: item.file,
        previewUrl: URL.createObjectURL(item.file),
        name: item.file.name,
        relativePath: item.relativePath,
        mimeType: normalizeAttachmentMimeType(item.file),
      }));
      onSelectFiles(newItems);
    } else if (onSelect && result.accepted[0]) {
      const first = result.accepted[0].file;
      onSelect(first, URL.createObjectURL(first));
    }
  };

  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const extracted = extractFilesFromFileList(e.target.files);
    processExtractedFiles(extracted);
    e.target.value = '';
  };

  const handleDrop = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
    if (disabled) return;

    const extracted = await extractFilesFromDrop(e.dataTransfer);
    processExtractedFiles(extracted);
  };

  const handleClearAll = () => {
    setError(null);
    setNotice(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
    if (folderInputRef.current) folderInputRef.current.value = '';
    if (onClearAll) onClearAll();
    else onRemove?.();
  };

  const handleNativeChooseClick = async (
    e: React.MouseEvent<HTMLElement>
  ) => {
    if (!isTauriDesktop()) return;
    e.preventDefault();
    if (disabled) return;
    try {
      const files = await pickNativeAttachmentFiles(isMultiMode);
      if (files && files.length > 0) {
        processExtractedFiles(extractFilesFromFileList(files));
      }
    } catch (err: unknown) {
      setError(
        err instanceof Error
          ? err.message
          : 'Could not open native file dialog.'
      );
    }
  };

  return (
    <div
      className="space-y-2"
      onDragOver={(e) => {
        e.preventDefault();
        if (!disabled) setIsDragging(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setIsDragging(false);
        }
      }}
      onDrop={(e) => void handleDrop(e)}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label
          htmlFor={fileInputId}
          className="block text-xs font-medium text-[var(--tt-text-muted)]"
        >
          {label}
        </label>
        <span id={hintId} className="text-[11px] text-[var(--tt-text-muted)]/80">
          {hint}
        </span>
      </div>

      {/* Multi-file input */}
      <input
        ref={fileInputRef}
        id={fileInputId}
        type="file"
        multiple={isMultiMode}
        accept="image/jpeg,image/png,image/webp,image/gif,application/pdf,.pdf"
        aria-describedby={hintId}
        disabled={disabled}
        onChange={handleFileInputChange}
        className="sr-only"
      />

      {/* Folder input (webkitdirectory set via DOM attribute for TS & cross-browser safety) */}
      {isMultiMode && (
        <input
          ref={(el) => {
            folderInputRef.current = el;
            if (el) {
              el.setAttribute('webkitdirectory', '');
              el.setAttribute('directory', '');
            }
          }}
          id={folderInputId}
          type="file"
          multiple
          aria-label={`Upload folder for ${label}`}
          disabled={disabled}
          onChange={handleFileInputChange}
          className="sr-only"
        />
      )}

      {/* Selected Thumbnails Preview */}
      {activeItems.length > 0 && (
        <div
          className={`rounded-xl border border-[var(--tt-border)] bg-[var(--tt-surface)] ${
            compact ? 'p-2' : 'p-2.5'
          } space-y-2.5`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-medium text-[var(--tt-text)]">
              {isMultiMode
                ? `${activeItems.length} ${activeItems.length === 1 ? 'file' : 'files'} attached`
                : activeItems[0].name}
            </span>
            <div className="flex items-center gap-2">
              {isMultiMode && remainingCapacity > 0 && (
                <>
                  <label
                    htmlFor={fileInputId}
                    className="text-[11px] font-medium text-[var(--tt-accent)] hover:underline cursor-pointer"
                  >
                    + Files
                  </label>
                  <label
                    htmlFor={folderInputId}
                    className="text-[11px] font-medium text-[var(--tt-accent)] hover:underline cursor-pointer"
                  >
                    + Folder
                  </label>
                </>
              )}
              <button
                type="button"
                disabled={disabled}
                onClick={handleClearAll}
                className="min-h-[28px] px-2 py-0.5 rounded-lg border border-[var(--tt-border)] bg-[var(--tt-card)] text-[11px] font-medium text-[var(--tt-text-muted)] hover:text-[var(--tt-accent)] hover:border-[var(--tt-accent)]/40 transition-colors cursor-pointer"
              >
                {activeItems.length > 1 ? 'Clear all' : 'Remove'}
              </button>
            </div>
          </div>

          <div
            className={`grid gap-2 ${
              isMultiMode && activeItems.length > 1
                ? 'grid-cols-2 sm:grid-cols-3 lg:grid-cols-4'
                : 'grid-cols-1'
            }`}
          >
            {activeItems.map((item) => (
              <div
                key={item.id}
                className="flex items-center justify-between gap-2 p-1.5 rounded-lg bg-[var(--tt-card)] border border-[var(--tt-border-subtle)] min-w-0"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <AttachmentThumb
                    src={item.previewUrl}
                    alt={`Selected file: ${item.relativePath || item.name}`}
                    mimeType={item.mimeType}
                    name={item.name}
                    size={40}
                    className="w-10 h-10 rounded-md object-cover border border-[var(--tt-border-subtle)] shrink-0 bg-[var(--tt-surface)]"
                  />
                  <div className="min-w-0">
                    <p
                      title={item.relativePath || item.name}
                      className="text-[11px] font-medium text-[var(--tt-text)] truncate"
                    >
                      {item.name}
                    </p>
                    {item.relativePath && item.relativePath !== item.name && (
                      <p
                        title={item.relativePath}
                        className="text-[10px] text-[var(--tt-text-muted)] truncate"
                      >
                        {item.relativePath}
                      </p>
                    )}
                  </div>
                </div>

                {isMultiMode && onRemoveItem && (
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => onRemoveItem(item.id)}
                    aria-label={`Remove ${item.name}`}
                    className="w-6 h-6 rounded-md text-[var(--tt-text-muted)] hover:text-[var(--tt-accent)] hover:bg-[var(--tt-surface)] flex items-center justify-center shrink-0 cursor-pointer"
                  >
                    <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M6 18L18 6M6 6l12 12" />
                    </svg>
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Dropzone with Choose Files & Upload Folder actions */}
      {activeItems.length === 0 && (
        <div
          className={`flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-dashed transition-colors ${
            isDragging
              ? 'border-[var(--tt-accent)] bg-[var(--tt-accent)]/10'
              : 'border-[var(--tt-border)] hover:border-[var(--tt-accent)] bg-[var(--tt-surface)]/50 hover:bg-[var(--tt-surface)]'
          } ${compact ? 'min-h-[42px] px-3 py-2' : 'min-h-[46px] px-4 py-2.5'} ${
            disabled ? 'opacity-50 pointer-events-none' : ''
          }`}
        >
          <div className="flex items-center gap-2 text-xs text-[var(--tt-text-muted)] min-w-0">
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
            <span className="truncate">
              {isDragging
                ? 'Drop files, PDFs or folder here'
                : compact
                  ? 'Attach completion files, PDFs or folder (optional)'
                  : 'Drop files, PDFs or folder, or choose below (optional)'}
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <label
              htmlFor={fileInputId}
              onClick={(e) => void handleNativeChooseClick(e)}
              className="px-2.5 py-1 rounded-lg bg-[var(--tt-card)] border border-[var(--tt-border)] hover:border-[var(--tt-accent)] text-[11px] font-medium text-[var(--tt-text)] transition-colors cursor-pointer"
            >
              {isMultiMode ? 'Choose files' : 'Choose file'}
            </label>
            {isMultiMode && (
              <label
                htmlFor={folderInputId}
                className="px-2.5 py-1 rounded-lg bg-[var(--tt-card)] border border-[var(--tt-border)] hover:border-[var(--tt-accent)] text-[11px] font-medium text-[var(--tt-text)] transition-colors cursor-pointer"
              >
                Upload folder
              </label>
            )}
          </div>
        </div>
      )}

      {notice && (
        <p role="status" className="text-[11px] text-[var(--tt-amber)] font-medium">
          {notice}
        </p>
      )}
      {error && (
        <p role="alert" className="text-[11px] text-[var(--tt-accent)] font-medium">
          {error}
        </p>
      )}
    </div>
  );
}

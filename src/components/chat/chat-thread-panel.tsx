'use client';

import React, { useEffect, useId, useRef, useState } from 'react';
import Link from 'next/link';
import { useAuth } from '@/context/auth-context';
import { useChat } from '@/context/chat-context';
import {
  formatChatTimeIST,
  MAX_CHAT_ATTACHMENTS,
  parseChatSegments,
  TEAM_CHANNEL_ID,
  type ChatAttachment,
} from '@/lib/chat';
import { getAccessTokenCoalesced } from '@/lib/api-client';
import { isTauriDesktop, pickNativeAttachmentFiles } from '@/lib/desktop';
import { normalizeAttachmentMimeType, validatePhotoFile } from '@/lib/photos';
import { AttachmentThumb } from '@/components/ui/attachment-thumb';
import { PhotoLightbox } from '@/components/ui/photo-lightbox';

interface ChatThreadPanelProps {
  channelId: string;
  title: string;
  subtitle?: string;
  isOnline?: boolean;
  compact?: boolean;
  onClose?: () => void;
  showExpandLink?: boolean;
  onBackMobile?: () => void;
}

export function ChatThreadPanel({
  channelId,
  title,
  subtitle,
  isOnline = false,
  compact = false,
  onClose,
  showExpandLink = false,
  onBackMobile,
}: ChatThreadPanelProps) {
  const { user } = useAuth();
  const {
    messagesByChannel,
    typingByChannel,
    loadingChannel,
    sendMessage,
    sendTyping,
  } = useChat();

  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [pendingAttachments, setPendingAttachments] = useState<ChatAttachment[]>([]);
  const [sendError, setSendError] = useState<string | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [lightboxState, setLightboxState] = useState<{
    title: string;
    urls: string[];
  } | null>(null);

  const inputId = useId();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const latestMessageRef = useRef<HTMLDivElement>(null);
  const lastCompositionEndRef = useRef<number | null>(null);

  const allMessages = messagesByChannel[channelId] ?? [];
  const trimmedSearch = searchQuery.trim().toLowerCase();
  const messages = trimmedSearch
    ? allMessages.filter(
        (m) =>
          m.text.toLowerCase().includes(trimmedSearch) ||
          m.senderName.toLowerCase().includes(trimmedSearch) ||
          (m.attachments || []).some((a) =>
            a.name.toLowerCase().includes(trimmedSearch)
          )
      )
    : allMessages;
  const typingStatus = typingByChannel[channelId];
  const isTeamRoom = channelId === TEAM_CHANNEL_ID;
  const lastMsgId = messages.length > 0 ? messages[messages.length - 1].id : null;

  // Scroll latest message into view on initial thread switch or newly arriving messages
  useEffect(() => {
    const latestEl = latestMessageRef.current;
    const container = scrollContainerRef.current;
    if (!latestEl || !container) return;

    if (
      typeof CSS !== 'undefined' &&
      typeof CSS.supports === 'function' &&
      CSS.supports('scroll-initial-target', 'nearest') &&
      messages.length <= 1
    ) {
      return;
    }

    latestEl.scrollIntoView({ behavior: 'auto', block: 'end' });
  }, [channelId, lastMsgId, messages.length]);

  const uploadSelectedFiles = async (files: File[]) => {
    if (files.length === 0) return;
    const remaining = MAX_CHAT_ATTACHMENTS - pendingAttachments.length;
    if (remaining <= 0) {
      setSendError(`Maximum of ${MAX_CHAT_ATTACHMENTS} attachments per message.`);
      return;
    }

    setUploading(true);
    setSendError(null);
    try {
      const token = await getAccessTokenCoalesced();
      if (!token) {
        setSendError('Session expired. Please sign in again.');
        return;
      }

      const uploaded: ChatAttachment[] = [];
      for (const file of files.slice(0, remaining)) {
        const mimeType = normalizeAttachmentMimeType(file);
        const validationErr = validatePhotoFile({
          type: mimeType,
          size: file.size,
          name: file.name,
        });
        if (validationErr) {
          setSendError(`${file.name}: ${validationErr}`);
          continue;
        }
        const formData = new FormData();
        formData.append('file', file);
        formData.append('kind', 'assigned');
        const res = await fetch('/api/photos/upload', {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
          body: formData,
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.path) {
          setSendError(data.error || `Failed to upload ${file.name}.`);
          continue;
        }
        uploaded.push({
          path: data.path as string,
          name: file.name,
          mimeType,
          url: (data.signedUrl as string | undefined) ?? null,
        });
      }

      if (uploaded.length > 0) {
        setPendingAttachments((prev) =>
          [...prev, ...uploaded].slice(0, MAX_CHAT_ATTACHMENTS)
        );
      }
    } catch (err: unknown) {
      setSendError(
        err instanceof Error ? err.message : 'Failed to upload attachment.'
      );
    } finally {
      setUploading(false);
    }
  };

  const handleAttachClick = async () => {
    if (uploading || sending) return;
    if (isTauriDesktop()) {
      try {
        const files = await pickNativeAttachmentFiles(true);
        if (files && files.length > 0) {
          await uploadSelectedFiles(files);
        }
      } catch (err: unknown) {
        setSendError(
          err instanceof Error ? err.message : 'Could not open file picker.'
        );
      }
      return;
    }
    fileInputRef.current?.click();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = draft.trim();
    if ((!trimmed && pendingAttachments.length === 0) || sending || uploading) return;

    const currentAttachments = pendingAttachments;
    setSending(true);
    setSendError(null);
    setDraft('');
    setPendingAttachments([]);

    const result = await sendMessage(channelId, trimmed, currentAttachments);
    if (!result.ok) {
      setDraft(trimmed);
      setPendingAttachments(currentAttachments);
      setSendError(result.error || 'Failed to send message.');
    }
    setSending(false);
  };

  const handleTextareaKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();

      // IME-safe check (native isComposing + Safari compositionend timestamp window fallback)
      if (e.nativeEvent.isComposing) return;
      if (
        lastCompositionEndRef.current !== null &&
        Math.abs(e.timeStamp - lastCompositionEndRef.current) < 50
      ) {
        return;
      }

      formRef.current?.requestSubmit();
    }
  };

  return (
    <div className="flex flex-col h-full min-h-0">
      {/* Thread Header */}
      <div
        className={`flex items-center justify-between gap-2 border-b border-[var(--tt-border-subtle)] shrink-0 ${
          compact ? 'px-3.5 py-2.5' : 'px-5 py-3.5'
        }`}
      >
        <div className="flex items-center gap-2.5 min-w-0">
          {onBackMobile && (
            <button
              type="button"
              onClick={onBackMobile}
              aria-label="Back to teammate list"
              className="md:hidden w-7 h-7 rounded-lg bg-[var(--tt-surface)] border border-[var(--tt-border)] flex items-center justify-center text-[var(--tt-text)] cursor-pointer shrink-0"
            >
              <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M15 19l-7-7 7-7" />
              </svg>
            </button>
          )}
          <div className="relative shrink-0">
            <div className="w-8 h-8 rounded-full bg-[var(--tt-surface)] border border-[var(--tt-border)] flex items-center justify-center text-xs font-semibold text-[var(--tt-text-strong)]">
              {isTeamRoom ? '#' : title.charAt(0).toUpperCase()}
            </div>
            {!isTeamRoom && (
              <span
                title={isOnline ? 'Online now' : 'Offline'}
                className={`w-2.5 h-2.5 rounded-full border-2 border-[var(--tt-card)] absolute -bottom-0.5 -right-0.5 ${
                  isOnline ? 'bg-[var(--tt-green)]' : 'bg-[var(--tt-text-muted)]/40'
                }`}
              />
            )}
          </div>

          <div className="min-w-0">
            <h2 className="text-xs sm:text-sm font-semibold text-[var(--tt-text-strong)] truncate">
              {title}
            </h2>
            <p className="text-[11px] text-[var(--tt-text-muted)] truncate">
              {typingStatus
                ? `${typingStatus.senderName} is typing...`
                : subtitle || (isOnline ? 'Online now' : isTeamRoom ? 'Instant team chat' : 'Offline — messages delivered immediately when online')}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => {
              setSearchOpen((prev) => !prev);
              if (searchOpen) setSearchQuery('');
            }}
            aria-label="Search messages"
            title="Search messages"
            className={`w-7 h-7 rounded-lg flex items-center justify-center transition-colors cursor-pointer ${
              searchOpen
                ? 'bg-[var(--tt-surface)] text-[var(--tt-accent)]'
                : 'text-[var(--tt-text-muted)] hover:text-[var(--tt-text)] hover:bg-[var(--tt-surface)]'
            }`}
          >
            <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M21 21l-4.35-4.35m0 0A7.5 7.5 0 105.6 5.6a7.5 7.5 0 0011.05 11.05z" />
            </svg>
          </button>
          {showExpandLink && (
            <Link
              href="/chat"
              onClick={onClose}
              className="px-2.5 py-1 rounded-lg text-[11px] font-medium text-[var(--tt-text-muted)] hover:text-[var(--tt-text-strong)] hover:bg-[var(--tt-surface)] transition-colors"
            >
              Full view →
            </Link>
          )}
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close chat panel"
              className="w-7 h-7 rounded-lg text-[var(--tt-text-muted)] hover:text-[var(--tt-text)] hover:bg-[var(--tt-surface)] flex items-center justify-center transition-colors cursor-pointer"
            >
              <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          )}
        </div>
      </div>

      {searchOpen && (
        <div className="px-3.5 py-2 border-b border-[var(--tt-border-subtle)] bg-[var(--tt-surface)]/40 shrink-0">
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search messages, @mentions, or files..."
            aria-label="Filter thread messages"
            className="w-full rounded-lg border border-[var(--tt-border)] bg-[var(--tt-card)] px-2.5 py-1.5 text-xs text-[var(--tt-text)] placeholder-[var(--tt-text-muted)]/60 focus:border-[var(--tt-accent)] focus:outline-none"
          />
        </div>
      )}

      {/* Scrollable Message Thread */}
      <div
        ref={scrollContainerRef}
        role="log"
        aria-live="polite"
        aria-relevant="additions"
        aria-label={`Messages with ${title}`}
        className={`flex-1 overflow-y-auto space-y-2.5 ${
          compact ? 'p-3 max-h-[300px] min-h-[220px]' : 'p-4 sm:p-5'
        }`}
      >
        {loadingChannel && messages.length === 0 ? (
          <div className="space-y-2.5 py-2">
            <div className="h-10 w-3/5 rounded-2xl bg-[var(--tt-surface)] animate-pulse" />
            <div className="h-10 w-1/2 ml-auto rounded-2xl bg-[var(--tt-surface)] animate-pulse" />
            <div className="h-10 w-2/3 rounded-2xl bg-[var(--tt-surface)] animate-pulse" />
          </div>
        ) : messages.length === 0 ? (
          <div className="h-full min-h-[150px] flex flex-col items-center justify-center text-center px-4 py-6">
            <p className="text-xs font-medium text-[var(--tt-text)]">
              No messages here yet
            </p>
            <p className="text-[11px] text-[var(--tt-text-muted)] mt-1">
              Send an immediate message to start the conversation with {title}.
            </p>
          </div>
        ) : (
          messages.map((msg, idx) => {
            const isMine = msg.senderId === user?.id;
            const isLatest = idx === messages.length - 1;

            return (
              <div
                key={msg.id}
                ref={isLatest ? latestMessageRef : undefined}
                tabIndex={isLatest ? -1 : undefined}
                className={`flex flex-col ${isMine ? 'items-end' : 'items-start'} ${
                  isLatest ? 'tt-chat-latest-msg' : ''
                } focus:outline-none`}
              >
                {!isMine && isTeamRoom && (
                  <span className="text-[10px] font-medium text-[var(--tt-text-muted)] mb-0.5 px-1">
                    {msg.senderName}
                    {msg.senderRole === 'admin' ? ' · Admin' : ''}
                  </span>
                )}
                <div
                  className={`max-w-[85%] rounded-2xl px-3.5 py-2 text-xs leading-relaxed break-words shadow-xs space-y-2 ${
                    isMine
                      ? 'bg-[var(--tt-accent)] text-white rounded-br-sm'
                      : 'bg-[var(--tt-surface)] border border-[var(--tt-border-subtle)] text-[var(--tt-text)] rounded-bl-sm'
                  }`}
                >
                  {msg.text && (
                    <p className="whitespace-pre-wrap">
                      {parseChatSegments(msg.text).map((seg, segIdx) => {
                        if (seg.type === 'mention') {
                          return (
                            <span
                              key={segIdx}
                              className={`font-semibold rounded px-1 ${
                                isMine
                                  ? 'bg-white/20 text-white'
                                  : 'bg-[var(--tt-accent)]/15 text-[var(--tt-accent)]'
                              }`}
                            >
                              {seg.value}
                            </span>
                          );
                        }
                        if (seg.type === 'task') {
                          return (
                            <Link
                              key={segIdx}
                              href="/today"
                              className={`underline underline-offset-2 font-medium ${
                                isMine ? 'text-white' : 'text-[var(--tt-accent)]'
                              }`}
                            >
                              {seg.value}
                            </Link>
                          );
                        }
                        return <React.Fragment key={segIdx}>{seg.value}</React.Fragment>;
                      })}
                    </p>
                  )}

                  {Array.isArray(msg.attachments) && msg.attachments.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 pt-0.5">
                      {msg.attachments.map((att) => (
                        <button
                          key={att.path}
                          type="button"
                          onClick={() => {
                            if (att.url) {
                              setLightboxState({
                                title: att.name,
                                urls: [att.url],
                              });
                            }
                          }}
                          title={att.name}
                          className="rounded-lg overflow-hidden border border-black/15 bg-[var(--tt-card)] flex items-center gap-1.5 pr-2 cursor-pointer hover:opacity-90 transition-opacity max-w-[190px]"
                        >
                          {att.url ? (
                            <AttachmentThumb
                              src={att.url}
                              alt={att.name}
                              mimeType={att.mimeType}
                              name={att.name}
                              size={36}
                              className="w-9 h-9 object-cover shrink-0 bg-[var(--tt-surface)]"
                            />
                          ) : (
                            <span className="w-9 h-9 shrink-0 bg-[var(--tt-surface)] flex items-center justify-center text-[10px] text-[var(--tt-text-muted)]">
                              FILE
                            </span>
                          )}
                          <span className="text-[10px] text-[var(--tt-text)] truncate">
                            {att.name}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <span className="text-[10px] text-[var(--tt-text-muted)] mt-0.5 px-1 font-mono">
                  {formatChatTimeIST(msg.createdAt)}
                </span>
              </div>
            );
          })
        )}
      </div>

      {/* Message Composer */}
      <form
        ref={formRef}
        onSubmit={handleSubmit}
        className={`border-t border-[var(--tt-border-subtle)] bg-[var(--tt-card)] shrink-0 ${
          compact ? 'p-2.5' : 'p-3.5 sm:p-4'
        }`}
      >
        {sendError && (
          <p role="alert" className="text-[11px] text-[var(--tt-accent)] mb-1.5 px-1">
            {sendError}
          </p>
        )}
        {pendingAttachments.length > 0 && (
          <div className="flex flex-wrap gap-1.5 mb-2">
            {pendingAttachments.map((att) => (
              <span
                key={att.path}
                className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg bg-[var(--tt-surface)] border border-[var(--tt-border)] text-[11px] text-[var(--tt-text)] max-w-[180px]"
              >
                <span className="truncate">{att.name}</span>
                <button
                  type="button"
                  aria-label={`Remove ${att.name}`}
                  onClick={() =>
                    setPendingAttachments((prev) =>
                      prev.filter((item) => item.path !== att.path)
                    )
                  }
                  className="text-[var(--tt-text-muted)] hover:text-[var(--tt-accent)] cursor-pointer shrink-0"
                >
                  ×
                </button>
              </span>
            ))}
          </div>
        )}
        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept="image/jpeg,image/png,image/webp,image/gif,application/pdf,.pdf"
          className="sr-only"
          onChange={(e) => {
            const list = e.target.files ? Array.from(e.target.files) : [];
            void uploadSelectedFiles(list);
            e.target.value = '';
          }}
        />
        <div className="flex items-end gap-2">
          <button
            type="button"
            disabled={uploading || sending}
            onClick={() => void handleAttachClick()}
            aria-label="Attach image or PDF"
            title="Attach image or PDF"
            className="h-10 w-10 rounded-xl border border-[var(--tt-border)] bg-[var(--tt-surface)] hover:border-[var(--tt-accent)] text-[var(--tt-text-muted)] hover:text-[var(--tt-text)] flex items-center justify-center transition-colors cursor-pointer shrink-0 disabled:opacity-50"
          >
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.75" d="M18.375 12.739l-7.693 7.693a4.5 4.5 0 01-6.364-6.364l10.94-10.94A3 3 0 1119.5 7.372L8.552 18.32m.009-.01l-.01.01m5.699-9.941l-7.81 7.81a1.5 1.5 0 002.112 2.13" />
            </svg>
          </button>
          <label htmlFor={inputId} className="sr-only">
            Message {title}
          </label>
          <textarea
            id={inputId}
            name="message"
            rows={1}
            value={draft}
            enterKeyHint="send"
            onChange={(e) => {
              setDraft(e.target.value);
              if (sendError) setSendError(null);
              if (e.target.value.trim()) {
                sendTyping(channelId);
              }
            }}
            onCompositionEnd={(e) => {
              lastCompositionEndRef.current = e.timeStamp;
            }}
            onKeyDown={handleTextareaKeyDown}
            placeholder={`Message ${title}...`}
            className="flex-1 min-h-[40px] max-h-28 rounded-xl border border-[var(--tt-border)] bg-[var(--tt-surface)] px-3 py-2 text-xs text-[var(--tt-text)] placeholder-[var(--tt-text-muted)]/60 focus:border-[var(--tt-accent)] focus:ring-1 focus:ring-[var(--tt-accent)] focus:outline-none resize-y"
          />
          <button
            type="submit"
            disabled={sending || uploading}
            aria-label="Send message"
            className="h-10 px-3.5 rounded-xl bg-[var(--tt-accent)] hover:bg-[var(--tt-accent-hover)] disabled:opacity-60 text-white text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer shrink-0"
          >
            <span>{uploading ? '...' : 'Send'}</span>
            <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth="2"
                d="M5 12h14m-6-6l6 6-6 6"
              />
            </svg>
          </button>
        </div>
      </form>

      <PhotoLightbox
        open={Boolean(lightboxState)}
        onClose={() => setLightboxState(null)}
        title={lightboxState?.title || 'Chat attachment'}
        imageUrl={lightboxState?.urls[0] ?? null}
        imageUrls={lightboxState?.urls ?? null}
      />
    </div>
  );
}

'use client';

import React, { useEffect, useId, useRef, useState } from 'react';
import Link from 'next/link';
import { useAuth } from '@/context/auth-context';
import { useChat } from '@/context/chat-context';
import { formatChatTimeIST, TEAM_CHANNEL_ID } from '@/lib/chat';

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
  const [sendError, setSendError] = useState<string | null>(null);

  const inputId = useId();
  const formRef = useRef<HTMLFormElement>(null);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const latestMessageRef = useRef<HTMLDivElement>(null);
  const lastCompositionEndRef = useRef<number | null>(null);

  const messages = messagesByChannel[channelId] ?? [];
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

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = draft.trim();
    if (!trimmed || sending) return;

    setSending(true);
    setSendError(null);
    setDraft('');

    const result = await sendMessage(channelId, trimmed);
    if (!result.ok) {
      setDraft(trimmed);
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
                  className={`max-w-[85%] rounded-2xl px-3.5 py-2 text-xs leading-relaxed break-words shadow-xs ${
                    isMine
                      ? 'bg-[var(--tt-accent)] text-white rounded-br-sm'
                      : 'bg-[var(--tt-surface)] border border-[var(--tt-border-subtle)] text-[var(--tt-text)] rounded-bl-sm'
                  }`}
                >
                  <p className="whitespace-pre-wrap">{msg.text}</p>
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
        <div className="flex items-end gap-2">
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
            disabled={sending}
            aria-label="Send message"
            className="h-10 px-3.5 rounded-xl bg-[var(--tt-accent)] hover:bg-[var(--tt-accent-hover)] disabled:opacity-60 text-white text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer shrink-0"
          >
            <span>Send</span>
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
    </div>
  );
}

'use client';

import React, { useEffect, useMemo, useRef } from 'react';
import { useAuth } from '@/context/auth-context';
import { useChat } from '@/context/chat-context';
import { getDmChannelId, TEAM_CHANNEL_ID } from '@/lib/chat';
import { ChatThreadPanel } from '@/components/chat/chat-thread-panel';

export function QuickChatHeaderButton() {
  const { user } = useAuth();
  const currentUserId = user?.id ?? null;
  const {
    members,
    onlineUserIds,
    unreadByChannel,
    totalUnreadCount,
    activeChannelId,
    isQuickChatOpen,
    setIsQuickChatOpen,
    selectChannel,
    loadChannelHistory,
    markChannelRead,
  } = useChat();

  const panelRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  const otherMembers = useMemo(() => {
    const others = members.filter((m) => m.id !== currentUserId);
    return others.sort((a, b) => {
      const cidA = currentUserId ? getDmChannelId(currentUserId, a.id) : '';
      const cidB = currentUserId ? getDmChannelId(currentUserId, b.id) : '';
      const unreadDiff = (unreadByChannel[cidB] ?? 0) - (unreadByChannel[cidA] ?? 0);
      if (unreadDiff !== 0) return unreadDiff;
      const onlineDiff =
        Number(onlineUserIds.has(b.id)) - Number(onlineUserIds.has(a.id));
      if (onlineDiff !== 0) return onlineDiff;
      return (a.name || a.email || '').localeCompare(b.name || b.email || '');
    });
  }, [members, currentUserId, unreadByChannel, onlineUserIds]);

  const activePartner = useMemo(() => {
    if (!currentUserId || activeChannelId === TEAM_CHANNEL_ID) return null;
    return (
      otherMembers.find((m) => getDmChannelId(currentUserId, m.id) === activeChannelId) ??
      null
    );
  }, [currentUserId, activeChannelId, otherMembers]);

  // Outside click / Escape dismissal for Quick Chat panel
  useEffect(() => {
    if (!isQuickChatOpen) return;

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setIsQuickChatOpen(false);
        triggerRef.current?.focus();
      }
    };

    const onPointerDown = (e: MouseEvent | TouchEvent) => {
      const target = e.target as Node;
      if (
        panelRef.current &&
        !panelRef.current.contains(target) &&
        !triggerRef.current?.contains(target)
      ) {
        setIsQuickChatOpen(false);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('touchstart', onPointerDown);

    return () => {
      window.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('touchstart', onPointerDown);
    };
  }, [isQuickChatOpen, setIsQuickChatOpen]);

  const handleToggle = () => {
    const nextOpen = !isQuickChatOpen;
    setIsQuickChatOpen(nextOpen);
    if (nextOpen) {
      markChannelRead(activeChannelId);
      void loadChannelHistory(activeChannelId);
    }
  };

  const displayUnread = totalUnreadCount > 9 ? '9+' : String(totalUnreadCount);
  const onlineOthersCount = otherMembers.filter((m) => onlineUserIds.has(m.id)).length;

  return (
    <div className="relative">
      <button
        ref={triggerRef}
        type="button"
        onClick={handleToggle}
        aria-label={`Team Chat${totalUnreadCount > 0 ? `, ${totalUnreadCount} unread` : ''}`}
        aria-expanded={isQuickChatOpen}
        aria-haspopup="dialog"
        title="Immediate Team & Direct Chat"
        className="relative w-8 h-8 rounded-full bg-[var(--tt-surface)] border border-[var(--tt-border)] flex items-center justify-center text-[var(--tt-text-muted)] hover:text-[var(--tt-text)] hover:border-[var(--tt-border-hover)] transition-colors cursor-pointer focus:outline-hidden focus:ring-2 focus:ring-[var(--tt-accent)]"
      >
        <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth="1.75"
            d="M8 10h.01M12 10h.01M16 10h.01M21 11.5a8.38 8.38 0 01-.9 3.8 8.5 8.5 0 01-7.6 4.7 8.38 8.38 0 01-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 01-.9-3.8 8.5 8.5 0 014.7-7.6 8.38 8.38 0 013.8-.9h.5a8.48 8.48 0 018 8v.5z"
          />
        </svg>

        {totalUnreadCount > 0 ? (
          <span className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-[var(--tt-accent)] text-white text-[9px] font-bold flex items-center justify-center shadow-[0_0_8px_var(--tt-accent)] pointer-events-none">
            {displayUnread}
          </span>
        ) : onlineOthersCount > 0 ? (
          <span className="absolute -top-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-[var(--tt-green)] border-2 border-[var(--tt-card)] pointer-events-none" />
        ) : null}
      </button>

      {isQuickChatOpen && (
        <div
          ref={panelRef}
          role="dialog"
          aria-label="Quick Team Chat"
          className="fixed inset-x-3 top-20 sm:top-full sm:mt-2.5 sm:inset-x-auto sm:right-0 sm:w-[370px] bg-[var(--tt-card)] border border-[var(--tt-border)] border-t-2 border-t-[var(--tt-accent)] rounded-2xl shadow-[var(--tt-shadow-modal)] z-50 overflow-hidden flex flex-col max-h-[75vh]"
        >
          {/* Quick Teammate & Team Room Selector Strip */}
          <div className="px-3 py-2 bg-[var(--tt-surface)]/70 border-b border-[var(--tt-border-subtle)] flex items-center gap-1.5 overflow-x-auto no-scrollbar shrink-0">
            <button
              type="button"
              onClick={() => selectChannel(TEAM_CHANNEL_ID)}
              className={`px-2.5 py-1 rounded-full text-[11px] font-medium whitespace-nowrap flex items-center gap-1.5 transition-colors cursor-pointer shrink-0 ${
                activeChannelId === TEAM_CHANNEL_ID
                  ? 'bg-[var(--tt-pill-active-bg)] text-[var(--tt-pill-active-text)]'
                  : 'bg-[var(--tt-card)] border border-[var(--tt-border-subtle)] text-[var(--tt-text-muted)] hover:text-[var(--tt-text)]'
              }`}
            >
              <span># Team</span>
              {(unreadByChannel[TEAM_CHANNEL_ID] ?? 0) > 0 && (
                <span className="w-1.5 h-1.5 rounded-full bg-[var(--tt-accent)]" />
              )}
            </button>

            {user?.id &&
              otherMembers.map((member) => {
                const dmId = getDmChannelId(user.id, member.id);
                const isSelected = activeChannelId === dmId;
                const isOnline = onlineUserIds.has(member.id);
                const unread = unreadByChannel[dmId] ?? 0;
                const label = (member.name || member.email || 'Teammate').split(' ')[0];

                return (
                  <button
                    key={member.id}
                    type="button"
                    onClick={() => selectChannel(dmId)}
                    className={`px-2.5 py-1 rounded-full text-[11px] font-medium whitespace-nowrap flex items-center gap-1.5 transition-colors cursor-pointer shrink-0 ${
                      isSelected
                        ? 'bg-[var(--tt-pill-active-bg)] text-[var(--tt-pill-active-text)]'
                        : 'bg-[var(--tt-card)] border border-[var(--tt-border-subtle)] text-[var(--tt-text-muted)] hover:text-[var(--tt-text)]'
                    }`}
                  >
                    <span
                      className={`w-1.5 h-1.5 rounded-full ${
                        isOnline ? 'bg-[var(--tt-green)]' : 'bg-[var(--tt-text-muted)]/40'
                      }`}
                    />
                    <span>{label}</span>
                    {unread > 0 && (
                      <span className="px-1 rounded-full bg-[var(--tt-accent)] text-white text-[9px] font-bold leading-tight">
                        {unread}
                      </span>
                    )}
                  </button>
                );
              })}
          </div>

          <ChatThreadPanel
            channelId={activeChannelId}
            title={
              activePartner
                ? activePartner.name || activePartner.email || 'Teammate'
                : 'Team Chat'
            }
            subtitle={
              activePartner
                ? activePartner.role === 'admin'
                  ? 'Admin · Direct chat'
                  : 'Teammate · Direct chat'
                : `${otherMembers.length + 1} members · Broadcasts live`
            }
            isOnline={activePartner ? onlineUserIds.has(activePartner.id) : false}
            compact
            showExpandLink
            onClose={() => setIsQuickChatOpen(false)}
          />
        </div>
      )}
    </div>
  );
}

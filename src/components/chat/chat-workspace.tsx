'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { DashboardShell } from '@/components/ui/dashboard-shell';
import { Card } from '@/components/ui/card';
import { useAuth } from '@/context/auth-context';
import { useChat } from '@/context/chat-context';
import { formatChatTimeIST, getDmChannelId, TEAM_CHANNEL_ID } from '@/lib/chat';
import { ChatThreadPanel } from './chat-thread-panel';

export function ChatWorkspace() {
  const { user, profile } = useAuth();
  const currentUserId = user?.id ?? null;
  const {
    members,
    onlineUserIds,
    previewsByChannel,
    unreadByChannel,
    activeChannelId,
    setChatPageActive,
    selectChannel,
    markChannelRead,
  } = useChat();

  const [searchQuery, setSearchQuery] = useState('');
  const [mobileShowThread, setMobileShowThread] = useState(false);

  useEffect(() => {
    setChatPageActive(true);
    markChannelRead(activeChannelId);
    return () => {
      setChatPageActive(false);
    };
  }, [setChatPageActive, markChannelRead, activeChannelId]);

  const otherMembers = useMemo(() => {
    const others = members.filter((m) => m.id !== currentUserId);
    const filtered = searchQuery.trim()
      ? others.filter((m) => {
          const q = searchQuery.toLowerCase();
          return (
            (m.name || '').toLowerCase().includes(q) ||
            (m.email || '').toLowerCase().includes(q) ||
            m.role.toLowerCase().includes(q)
          );
        })
      : others;

    return [...filtered].sort((a, b) => {
      const cidA = currentUserId ? getDmChannelId(currentUserId, a.id) : '';
      const cidB = currentUserId ? getDmChannelId(currentUserId, b.id) : '';
      const unreadDiff = (unreadByChannel[cidB] ?? 0) - (unreadByChannel[cidA] ?? 0);
      if (unreadDiff !== 0) return unreadDiff;
      const latestDiff =
        (previewsByChannel[cidB]?.createdAtMs ?? 0) -
        (previewsByChannel[cidA]?.createdAtMs ?? 0);
      if (latestDiff !== 0) return latestDiff;
      const onlineDiff =
        Number(onlineUserIds.has(b.id)) - Number(onlineUserIds.has(a.id));
      if (onlineDiff !== 0) return onlineDiff;
      return (a.name || a.email || '').localeCompare(b.name || b.email || '');
    });
  }, [members, currentUserId, searchQuery, unreadByChannel, previewsByChannel, onlineUserIds]);

  const activePartner = useMemo(() => {
    if (!currentUserId || activeChannelId === TEAM_CHANNEL_ID) return null;
    return (
      members.find(
        (m) => m.id !== currentUserId && getDmChannelId(currentUserId, m.id) === activeChannelId
      ) ?? null
    );
  }, [currentUserId, activeChannelId, members]);

  const teamPreview = previewsByChannel[TEAM_CHANNEL_ID];
  const teamUnread = unreadByChannel[TEAM_CHANNEL_ID] ?? 0;
  const onlineCount = otherMembers.filter((m) => onlineUserIds.has(m.id)).length;

  const handleChooseChannel = (channelId: string) => {
    selectChannel(channelId);
    setMobileShowThread(true);
  };

  return (
    <DashboardShell
      searchPlaceholder="Search teammates to chat..."
      searchValue={searchQuery}
      onSearchChange={setSearchQuery}
    >
      <div className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-[var(--tt-text-strong)]">
              Team Chat
            </h1>
            <p className="text-xs text-[var(--tt-text-muted)] mt-0.5">
              Immediate team room and 1-on-1 direct chat with every teammate &middot;{' '}
              {onlineCount} {onlineCount === 1 ? 'teammate' : 'teammates'} online now
            </p>
          </div>
          {profile?.name && (
            <span className="inline-flex items-center gap-1.5 text-xs text-[var(--tt-text-muted)] self-start sm:self-auto px-3 py-1 rounded-full bg-[var(--tt-surface)] border border-[var(--tt-border-subtle)]">
              <span className="w-2 h-2 rounded-full bg-[var(--tt-green)]" />
              Active as {profile.name}
            </span>
          )}
        </div>

        <Card className="!p-0 overflow-hidden h-[calc(100vh-14rem)] min-h-[500px] grid grid-cols-1 md:grid-cols-12">
          {/* Teammates & Channels Roster */}
          <aside
            aria-label="Teammates and chat channels"
            className={`md:col-span-4 lg:col-span-4 border-b md:border-b-0 md:border-r border-[var(--tt-border-subtle)] flex flex-col min-h-0 bg-[var(--tt-bg)]/30 ${
              mobileShowThread ? 'hidden md:flex' : 'flex'
            }`}
          >
            <div className="px-4 py-3 border-b border-[var(--tt-border-subtle)] shrink-0">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--tt-text-muted)]">
                Channels &amp; Direct Messages
              </p>
            </div>

            <div className="flex-1 overflow-y-auto p-2.5 space-y-1">
              {/* All Team Room */}
              <button
                type="button"
                onClick={() => handleChooseChannel(TEAM_CHANNEL_ID)}
                className={`w-full text-left p-2.5 rounded-xl border transition-all flex items-start gap-3 cursor-pointer ${
                  activeChannelId === TEAM_CHANNEL_ID
                    ? 'bg-[var(--tt-surface)] border-[var(--tt-accent)]/50 shadow-xs'
                    : 'bg-transparent border-transparent hover:bg-[var(--tt-surface)]/70'
                }`}
              >
                <div className="w-9 h-9 rounded-full bg-[var(--tt-accent)]/15 border border-[var(--tt-accent)]/30 text-[var(--tt-accent)] font-bold text-sm flex items-center justify-center shrink-0">
                  #
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-[var(--tt-text-strong)] truncate">
                      Team Room (Everyone)
                    </span>
                    {teamPreview && (
                      <span className="text-[10px] text-[var(--tt-text-muted)] font-mono shrink-0">
                        {formatChatTimeIST(teamPreview.createdAt)}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center justify-between gap-2 mt-0.5">
                    <p className="text-[11px] text-[var(--tt-text-muted)] truncate">
                      {teamPreview
                        ? `${teamPreview.senderId === user?.id ? 'You' : teamPreview.senderName}: ${teamPreview.text}`
                        : 'Broadcast message to the entire team'}
                    </p>
                    {teamUnread > 0 && (
                      <span className="px-1.5 py-0.5 rounded-full bg-[var(--tt-accent)] text-white text-[9px] font-bold shrink-0">
                        {teamUnread}
                      </span>
                    )}
                  </div>
                </div>
              </button>

              <div className="pt-2 pb-1 px-2">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-[var(--tt-text-muted)]">
                  Every Teammate ({otherMembers.length})
                </span>
              </div>

              {otherMembers.map((member) => {
                if (!user?.id) return null;
                const dmId = getDmChannelId(user.id, member.id);
                const isSelected = activeChannelId === dmId;
                const isOnline = onlineUserIds.has(member.id);
                const preview = previewsByChannel[dmId];
                const unread = unreadByChannel[dmId] ?? 0;
                const displayName = member.name || member.email || 'Teammate';

                return (
                  <button
                    key={member.id}
                    type="button"
                    onClick={() => handleChooseChannel(dmId)}
                    className={`w-full text-left p-2.5 rounded-xl border transition-all flex items-start gap-3 cursor-pointer ${
                      isSelected
                        ? 'bg-[var(--tt-surface)] border-[var(--tt-accent)]/50 shadow-xs'
                        : 'bg-transparent border-transparent hover:bg-[var(--tt-surface)]/70'
                    }`}
                  >
                    <div className="relative shrink-0">
                      <div className="w-9 h-9 rounded-full bg-[var(--tt-card)] border border-[var(--tt-border)] text-xs font-semibold text-[var(--tt-text-strong)] flex items-center justify-center">
                        {displayName.charAt(0).toUpperCase()}
                      </div>
                      <span
                        title={isOnline ? 'Online' : 'Offline'}
                        className={`w-2.5 h-2.5 rounded-full border-2 border-[var(--tt-card)] absolute -bottom-0.5 -right-0.5 ${
                          isOnline ? 'bg-[var(--tt-green)]' : 'bg-[var(--tt-text-muted)]/40'
                        }`}
                      />
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-[var(--tt-text-strong)] truncate">
                          {displayName}
                          {member.role === 'admin' ? ' · Admin' : ''}
                        </span>
                        {preview && (
                          <span className="text-[10px] text-[var(--tt-text-muted)] font-mono shrink-0">
                            {formatChatTimeIST(preview.createdAt)}
                          </span>
                        )}
                      </div>

                      <div className="flex items-center justify-between gap-2 mt-0.5">
                        <p className="text-[11px] text-[var(--tt-text-muted)] truncate">
                          {preview
                            ? `${preview.senderId === user.id ? 'You: ' : ''}${preview.text}`
                            : isOnline
                              ? 'Online — start immediate chat'
                              : member.email || 'Direct message'}
                        </p>
                        {unread > 0 && (
                          <span className="px-1.5 py-0.5 rounded-full bg-[var(--tt-accent)] text-white text-[9px] font-bold shrink-0">
                            {unread}
                          </span>
                        )}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </aside>

          {/* Active Immediate Chat Conversation */}
          <section
            aria-label="Conversation thread"
            className={`md:col-span-8 lg:col-span-8 flex flex-col min-h-0 ${
              mobileShowThread ? 'flex' : 'hidden md:flex'
            }`}
          >
            <ChatThreadPanel
              channelId={activeChannelId}
              title={
                activePartner
                  ? activePartner.name || activePartner.email || 'Teammate'
                  : 'Team Room (Everyone)'
              }
              subtitle={
                activePartner
                  ? `${activePartner.role === 'admin' ? 'Admin' : 'Teammate'} · ${
                      onlineUserIds.has(activePartner.id)
                        ? 'Online now'
                        : 'Immediate chat (delivered live & saved)'
                    }`
                  : `${members.length} team members · Everyone gets instant updates`
              }
              isOnline={activePartner ? onlineUserIds.has(activePartner.id) : false}
              onBackMobile={() => setMobileShowThread(false)}
            />
          </section>
        </Card>
      </div>
    </DashboardShell>
  );
}

'use client';

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { useAuth } from './auth-context';
import { supabase, type Profile } from '@/lib/supabase';
import {
  TEAM_CHANNEL_ID,
  getDmChannelId,
  loadChatLastSeenMap,
  mergeChatMessages,
  messageMentionsUser,
  sanitizeChatText,
  saveChatLastSeen,
  type ChatAttachment,
  type ChatMessage,
} from '@/lib/chat';
import { getCachedValue } from '@/lib/client-cache';
import { fetchTeamUsersCached, getAccessTokenCoalesced } from '@/lib/api-client';
import {
  createFreshRealtimeChannel,
  safeSubscribeChannel,
  sendEphemeralBroadcast,
} from '@/lib/realtime-helper';
import {
  isTauriDesktop,
  sendNativeDesktopNotification,
  setDesktopTrayBadge,
} from '@/lib/desktop';

interface TypingStatus {
  senderId: string;
  senderName: string;
  expiresAt: number;
}

interface ChatContextValue {
  members: Profile[];
  onlineUserIds: Set<string>;
  messagesByChannel: Record<string, ChatMessage[]>;
  previewsByChannel: Record<string, ChatMessage>;
  unreadByChannel: Record<string, number>;
  totalUnreadCount: number;
  typingByChannel: Record<string, TypingStatus>;
  activeChannelId: string;
  isQuickChatOpen: boolean;
  loadingChannel: boolean;
  setIsQuickChatOpen: (open: boolean) => void;
  setChatPageActive: (active: boolean) => void;
  selectChannel: (channelId: string) => void;
  openQuickChatWith: (targetUserId: string | null) => void;
  loadChannelHistory: (channelId: string) => Promise<void>;
  sendMessage: (
    channelId: string,
    text: string,
    attachments?: ChatAttachment[]
  ) => Promise<{ ok: boolean; error?: string }>;
  sendTyping: (channelId: string) => void;
  markChannelRead: (channelId: string, timestampMs?: number) => void;
}

const ChatContext = createContext<ChatContextValue | undefined>(undefined);

function createClientMessageId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `msg-${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
  }
  return `msg-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
}

export function ChatProvider({ children }: { children: ReactNode }) {
  const { user, profile } = useAuth();
  const currentUserId = user?.id ?? null;

  const [members, setMembers] = useState<Profile[]>(
    () => getCachedValue<Profile[]>('shared:users') ?? []
  );
  const [onlineUserIds, setOnlineUserIds] = useState<Set<string>>(() => new Set());
  const [messagesByChannel, setMessagesByChannel] = useState<
    Record<string, ChatMessage[]>
  >({});
  const [previewsByChannel, setPreviewsByChannel] = useState<
    Record<string, ChatMessage>
  >({});
  const [unreadByChannel, setUnreadByChannel] = useState<Record<string, number>>(
    {}
  );
  const [typingByChannel, setTypingByChannel] = useState<
    Record<string, TypingStatus>
  >({});
  const [activeChannelId, setActiveChannelId] = useState<string>(TEAM_CHANNEL_ID);
  const [isQuickChatOpen, setIsQuickChatOpen] = useState(false);
  const [chatPageActive, setChatPageActive] = useState(false);
  const [loadingChannel, setLoadingChannel] = useState(false);

  const teamChannelRef = useRef<RealtimeChannel | null>(null);
  const inboxChannelRef = useRef<RealtimeChannel | null>(null);
  const lastTypingSentRef = useRef<Record<string, number>>({});
  const activeChannelRef = useRef(activeChannelId);
  const chatVisibleRef = useRef(false);
  const myNameRef = useRef(profile?.name || user?.email || 'Teammate');

  useEffect(() => {
    myNameRef.current = profile?.name || user?.email || 'Teammate';
  }, [profile?.name, user?.email]);

  useEffect(() => {
    activeChannelRef.current = activeChannelId;
  }, [activeChannelId]);

  useEffect(() => {
    chatVisibleRef.current = isQuickChatOpen || chatPageActive;
  }, [isQuickChatOpen, chatPageActive]);

  const markChannelRead = useCallback(
    (channelId: string, timestampMs: number = Date.now()) => {
      if (!currentUserId) return;
      saveChatLastSeen(currentUserId, channelId, timestampMs);
      setUnreadByChannel((prev) => {
        if (!prev[channelId]) return prev;
        const next = { ...prev };
        delete next[channelId];
        return next;
      });
    },
    [currentUserId]
  );

  const handleIncomingMessage = useCallback(
    (msg: ChatMessage) => {
      if (!currentUserId || !msg?.id || !msg?.channelId) return;

      setMessagesByChannel((prev) => {
        const existing = prev[msg.channelId] ?? [];
        const merged = mergeChatMessages(existing, [msg]);
        if (merged === existing) return prev;
        return { ...prev, [msg.channelId]: merged };
      });

      setPreviewsByChannel((prev) => {
        const current = prev[msg.channelId];
        if (current && current.createdAtMs > msg.createdAtMs) return prev;
        return { ...prev, [msg.channelId]: msg };
      });

      const windowHidden =
        typeof document !== 'undefined' && document.hidden;
      const isCurrentlyViewing =
        !windowHidden &&
        chatVisibleRef.current &&
        activeChannelRef.current === msg.channelId;

      if (msg.senderId === currentUserId || isCurrentlyViewing) {
        saveChatLastSeen(currentUserId, msg.channelId, msg.createdAtMs);
        setUnreadByChannel((prev) => {
          if (!prev[msg.channelId]) return prev;
          const next = { ...prev };
          delete next[msg.channelId];
          return next;
        });
      } else {
        setUnreadByChannel((prev) => ({
          ...prev,
          [msg.channelId]: (prev[msg.channelId] ?? 0) + 1,
        }));
        if (isTauriDesktop() && msg.senderId !== currentUserId) {
          const isMention = messageMentionsUser(
            msg.text,
            myNameRef.current,
            user?.email
          );
          const channelLabel =
            msg.channelId === TEAM_CHANNEL_ID ? 'Team Chat' : 'Direct Message';
          const title = isMention
            ? `Mentioned by ${msg.senderName || 'Teammate'}`
            : `${msg.senderName || 'Teammate'} · ${channelLabel}`;
          const bodyText =
            msg.text.slice(0, 140) ||
            (msg.attachments?.length ? 'Sent an attachment' : '');
          void sendNativeDesktopNotification(title, bodyText, '/chat');
        }
      }

      // Clear typing badge for sender as soon as their message lands
      setTypingByChannel((prev) => {
        const existingTyping = prev[msg.channelId];
        if (!existingTyping || existingTyping.senderId !== msg.senderId) {
          return prev;
        }
        const next = { ...prev };
        delete next[msg.channelId];
        return next;
      });
    },
    [currentUserId, user?.email]
  );

  // Load team roster & latest chat overview previews
  useEffect(() => {
    if (!currentUserId) return;
    let active = true;

    async function bootstrapChatData() {
      try {
        const token = await getAccessTokenCoalesced();
        if (!token || !active) return;

        const [usersList, overviewRes] = await Promise.all([
          fetchTeamUsersCached(token),
          fetch('/api/chat?overview=1', {
            headers: { Authorization: `Bearer ${token}` },
          }),
        ]);

        if (!active) return;

        if (usersList.length > 0) {
          setMembers(usersList);
        }

        if (overviewRes.ok) {
          const overviewJson = await overviewRes.json();
          const previews = Array.isArray(overviewJson.previews)
            ? (overviewJson.previews as Array<{
                channelId: string;
                lastMessage: ChatMessage | null;
              }>)
            : [];

          const seenMap = loadChatLastSeenMap(currentUserId!);
          const nextPreviews: Record<string, ChatMessage> = {};
          const nextUnreads: Record<string, number> = {};

          for (const entry of previews) {
            if (!entry.lastMessage) continue;
            nextPreviews[entry.channelId] = entry.lastMessage;
            const lastSeen = seenMap[entry.channelId] ?? 0;
            if (
              entry.lastMessage.senderId !== currentUserId &&
              entry.lastMessage.createdAtMs > lastSeen
            ) {
              nextUnreads[entry.channelId] = 1;
            }
          }

          setPreviewsByChannel((prev) => ({ ...prev, ...nextPreviews }));
          setUnreadByChannel((prev) => ({ ...nextUnreads, ...prev }));
        }
      } catch (err) {
        console.error('Error loading chat overview:', err);
      }
    }

    void bootstrapChatData();
    return () => {
      active = false;
    };
  }, [currentUserId]);

  const loadChannelHistory = useCallback(
    async (channelId: string) => {
      if (!currentUserId || !channelId) return;
      try {
        const token = (await supabase.auth.getSession()).data.session?.access_token;
        if (!token) return;
        setLoadingChannel(true);

        const res = await fetch(
          `/api/chat?channelId=${encodeURIComponent(channelId)}&limit=80`,
          { headers: { Authorization: `Bearer ${token}` } }
        );
        if (!res.ok) return;
        const json = await res.json();
        const fetched = Array.isArray(json.messages)
          ? (json.messages as ChatMessage[])
          : [];

        setMessagesByChannel((prev) => ({
          ...prev,
          [channelId]: mergeChatMessages(prev[channelId] ?? [], fetched),
        }));

        if (fetched.length > 0) {
          const latest = fetched[fetched.length - 1];
          setPreviewsByChannel((prev) => ({ ...prev, [channelId]: latest }));
          if (chatVisibleRef.current && activeChannelRef.current === channelId) {
            markChannelRead(channelId, latest.createdAtMs);
          }
        }
      } catch (err) {
        console.error('Failed to load channel messages:', err);
      } finally {
        setLoadingChannel(false);
      }
    },
    [currentUserId, markChannelRead]
  );

  // Subscribe to Realtime presence, Team broadcast, and User DM inbox
  useEffect(() => {
    if (!currentUserId) return;

    let active = true;
    let presenceChannel: RealtimeChannel | null = null;
    let teamChannel: RealtimeChannel | null = null;
    let inboxChannel: RealtimeChannel | null = null;

    async function connectRealtime() {
      const uid = currentUserId;
      if (!uid) return;

      const nextPresence = await createFreshRealtimeChannel(supabase, 'tt-presence', {
        config: { presence: { key: uid } },
      });
      if (!active) {
        void supabase.removeChannel(nextPresence);
        return;
      }
      presenceChannel = nextPresence;

      const syncPresence = () => {
        try {
          const state = nextPresence.presenceState<{ userId?: string }>();
          const online = new Set<string>(Object.keys(state));
          online.add(uid);
          setOnlineUserIds(online);
        } catch {
          // Ignore transient presence state reads during reload
        }
      };

      safeSubscribeChannel(
        nextPresence,
        (ch) => {
          ch.on('presence', { event: 'sync' }, syncPresence)
            .on('presence', { event: 'join' }, syncPresence)
            .on('presence', { event: 'leave' }, syncPresence);
        },
        (status) => {
          if (status === 'SUBSCRIBED') {
            void nextPresence
              .track({
                userId: uid,
                name: myNameRef.current,
                onlineAt: new Date().toISOString(),
              })
              .catch(() => {});
          }
        }
      );

      const nextTeam = await createFreshRealtimeChannel(supabase, 'tt-chat-team', {
        config: { broadcast: { self: false } },
      });
      if (!active) {
        void supabase.removeChannel(nextTeam);
        return;
      }
      teamChannel = nextTeam;
      teamChannelRef.current = nextTeam;

      const handleTypingEvent = ({ payload }: { payload: unknown }) => {
        const data = payload as {
          channelId: string;
          senderId: string;
          senderName: string;
        } | null;
        if (!data || data.senderId === uid) return;
        setTypingByChannel((prev) => ({
          ...prev,
          [data.channelId]: {
            senderId: data.senderId,
            senderName: data.senderName,
            expiresAt: Date.now() + 3000,
          },
        }));
      };

      safeSubscribeChannel(nextTeam, (ch) => {
        ch.on('broadcast', { event: 'chat_message' }, ({ payload }) => {
          handleIncomingMessage(payload as ChatMessage);
        }).on('broadcast', { event: 'typing' }, handleTypingEvent);
      });

      const nextInbox = await createFreshRealtimeChannel(
        supabase,
        `tt-chat-user:${uid}`,
        { config: { broadcast: { self: false } } }
      );
      if (!active) {
        void supabase.removeChannel(nextInbox);
        return;
      }
      inboxChannel = nextInbox;
      inboxChannelRef.current = nextInbox;

      safeSubscribeChannel(nextInbox, (ch) => {
        ch.on('broadcast', { event: 'chat_message' }, ({ payload }) => {
          handleIncomingMessage(payload as ChatMessage);
        }).on('broadcast', { event: 'typing' }, handleTypingEvent);
      });
    }

    void connectRealtime();

    const typingCleanupTimer = setInterval(() => {
      const now = Date.now();
      setTypingByChannel((prev) => {
        let changed = false;
        const next: Record<string, TypingStatus> = {};
        for (const [k, v] of Object.entries(prev)) {
          if (v.expiresAt > now) {
            next[k] = v;
          } else {
            changed = true;
          }
        }
        return changed ? next : prev;
      });
    }, 1500);

    return () => {
      active = false;
      clearInterval(typingCleanupTimer);
      teamChannelRef.current = null;
      inboxChannelRef.current = null;
      if (presenceChannel) void supabase.removeChannel(presenceChannel);
      if (teamChannel) void supabase.removeChannel(teamChannel);
      if (inboxChannel) void supabase.removeChannel(inboxChannel);
    };
  }, [currentUserId, handleIncomingMessage]);

  // Keep active visible thread synced with server fallback polling (4s when open)
  useEffect(() => {
    if (!currentUserId || (!isQuickChatOpen && !chatPageActive)) return;

    const initialSync = setTimeout(() => {
      void loadChannelHistory(activeChannelId);
    }, 0);
    const poll = setInterval(() => {
      void loadChannelHistory(activeChannelId);
    }, 4000);

    return () => {
      clearTimeout(initialSync);
      clearInterval(poll);
    };
  }, [currentUserId, activeChannelId, isQuickChatOpen, chatPageActive, loadChannelHistory]);

  const selectChannel = useCallback(
    (channelId: string) => {
      setActiveChannelId(channelId);
      markChannelRead(channelId);
      void loadChannelHistory(channelId);
    },
    [markChannelRead, loadChannelHistory]
  );

  const openQuickChatWith = useCallback(
    (targetUserId: string | null) => {
      if (!currentUserId) return;
      const cid = targetUserId
        ? getDmChannelId(currentUserId, targetUserId)
        : TEAM_CHANNEL_ID;
      setActiveChannelId(cid);
      setIsQuickChatOpen(true);
      markChannelRead(cid);
      void loadChannelHistory(cid);
    },
    [currentUserId, markChannelRead, loadChannelHistory]
  );

  const sendTyping = useCallback(
    (channelId: string) => {
      if (!currentUserId) return;
      const now = Date.now();
      const lastSent = lastTypingSentRef.current[channelId] ?? 0;
      if (now - lastSent < 1800) return;
      lastTypingSentRef.current[channelId] = now;

      const payload = {
        channelId,
        senderId: currentUserId,
        senderName: profile?.name || user?.email || 'Teammate',
      };

      if (channelId === TEAM_CHANNEL_ID) {
        void teamChannelRef.current
          ?.send({
            type: 'broadcast',
            event: 'typing',
            payload,
          })
          .catch(() => {});
      } else if (channelId.startsWith('dm:')) {
        const parts = channelId.slice(3).split('__');
        const recipientId = parts[0] === currentUserId ? parts[1] : parts[0];
        if (recipientId) {
          void sendEphemeralBroadcast(
            supabase,
            `tt-chat-user:${recipientId}`,
            'typing',
            payload
          );
        }
      }
    },
    [currentUserId, profile?.name, user?.email]
  );

  const sendMessage = useCallback(
    async (
      channelId: string,
      rawText: string,
      attachments: ChatAttachment[] = []
    ): Promise<{ ok: boolean; error?: string }> => {
      if (!currentUserId) {
        return { ok: false, error: 'You must be signed in to send messages.' };
      }

      const text = sanitizeChatText(rawText);
      if (!text && attachments.length === 0) {
        return { ok: false, error: 'Message cannot be empty.' };
      }

      const id = createClientMessageId();
      const nowMs = Date.now();
      let recipientId: string | null = null;

      if (channelId !== TEAM_CHANNEL_ID && channelId.startsWith('dm:')) {
        const parts = channelId.slice(3).split('__');
        recipientId = parts[0] === currentUserId ? parts[1] : parts[0];
      }

      const optimisticMsg: ChatMessage = {
        id,
        channelId,
        senderId: currentUserId,
        senderName: profile?.name || user?.email || 'You',
        senderRole: profile?.role ?? null,
        recipientId,
        text,
        ...(attachments.length > 0 ? { attachments } : {}),
        createdAt: new Date(nowMs).toISOString(),
        createdAtMs: nowMs,
      };

      // 1. Immediate optimistic UI update
      handleIncomingMessage(optimisticMsg);

      // 2. Immediate Realtime broadcast to recipients & multi-tab inbox
      if (channelId === TEAM_CHANNEL_ID) {
        void teamChannelRef.current
          ?.send({
            type: 'broadcast',
            event: 'chat_message',
            payload: optimisticMsg,
          })
          .catch(() => {});
      } else if (recipientId) {
        void sendEphemeralBroadcast(
          supabase,
          `tt-chat-user:${recipientId}`,
          'chat_message',
          optimisticMsg
        );
        void inboxChannelRef.current
          ?.httpSend('chat_message', optimisticMsg)
          .catch(() => {});
      }

      // 3. Durable server persistence
      try {
        const token = (await supabase.auth.getSession()).data.session?.access_token;
        if (!token) {
          return { ok: false, error: 'Session expired. Please sign in again.' };
        }

        const res = await fetch('/api/chat', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            id,
            channelId,
            text,
            ...(attachments.length > 0 ? { attachments } : {}),
          }),
        });

        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          return { ok: false, error: data.error || 'Failed to send message.' };
        }

        if (data.message) {
          handleIncomingMessage(data.message as ChatMessage);
        }

        return { ok: true };
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : 'Network error sending message.';
        return { ok: false, error: msg };
      }
    },
    [currentUserId, profile?.name, profile?.role, user?.email, handleIncomingMessage]
  );

  const totalUnreadCount = useMemo(
    () => Object.values(unreadByChannel).reduce((sum, n) => sum + n, 0),
    [unreadByChannel]
  );

  useEffect(() => {
    if (!isTauriDesktop()) return;
    const summary =
      totalUnreadCount > 0 ? `${totalUnreadCount} unread chat` : '';
    void setDesktopTrayBadge(totalUnreadCount, summary);
  }, [totalUnreadCount]);

  const value: ChatContextValue = {
    members,
    onlineUserIds,
    messagesByChannel,
    previewsByChannel,
    unreadByChannel,
    totalUnreadCount,
    typingByChannel,
    activeChannelId,
    isQuickChatOpen,
    loadingChannel,
    setIsQuickChatOpen,
    setChatPageActive,
    selectChannel,
    openQuickChatWith,
    loadChannelHistory,
    sendMessage,
    sendTyping,
    markChannelRead,
  };

  return <ChatContext.Provider value={value}>{children}</ChatContext.Provider>;
}

export function useChat(): ChatContextValue {
  const ctx = useContext(ChatContext);
  if (!ctx) {
    throw new Error('useChat must be used within a ChatProvider');
  }
  return ctx;
}

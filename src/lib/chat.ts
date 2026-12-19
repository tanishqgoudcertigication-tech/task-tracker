export interface ChatAttachment {
  path: string;
  name: string;
  mimeType: string;
  url?: string | null;
}

export interface ChatMessage {
  id: string;
  channelId: string;
  senderId: string;
  senderName: string;
  senderRole?: 'admin' | 'teammate' | null;
  recipientId: string | null;
  text: string;
  attachments?: ChatAttachment[];
  createdAt: string;
  createdAtMs: number;
}

export interface ChatChannelPreview {
  channelId: string;
  lastMessage: ChatMessage | null;
  unreadCount: number;
}

export const TEAM_CHANNEL_ID = 'team';
export const MAX_CHAT_MESSAGE_LENGTH = 2000;
export const MAX_CHAT_ATTACHMENTS = 4;

/**
 * Validates that a chat attachment path points strictly to an uploaded proofs file owned by userId.
 */
export function isValidChatAttachmentPath(
  path: string,
  ownerUserId?: string
): boolean {
  if (typeof path !== 'string' || !path || path.includes('..') || path.includes('\\')) {
    return false;
  }
  if (!/^(assigned|completed)\/[a-zA-Z0-9_-]+\/[a-zA-Z0-9._-]+$/.test(path)) {
    return false;
  }
  if (ownerUserId) {
    return (
      path.startsWith(`assigned/${ownerUserId}/`) ||
      path.startsWith(`completed/${ownerUserId}/`)
    );
  }
  return true;
}

/**
 * Returns true if chat text contains an @mention matching the user's name or email prefix.
 */
export function messageMentionsUser(
  text: string,
  userName?: string | null,
  userEmail?: string | null
): boolean {
  if (!text || !text.includes('@')) return false;
  const lower = text.toLowerCase();
  const candidates = new Set<string>();
  if (userName) {
    const clean = userName.trim().toLowerCase();
    if (clean) {
      candidates.add(clean.split(/\s+/)[0]);
      candidates.add(clean.replace(/\s+/g, ''));
    }
  }
  if (userEmail) {
    const prefix = userEmail.split('@')[0]?.trim().toLowerCase();
    if (prefix) candidates.add(prefix);
  }
  for (const token of candidates) {
    if (token.length >= 2) {
      const escaped = token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      if (new RegExp(`(^|\\s)@${escaped}\\b`, 'i').test(lower)) {
        return true;
      }
    }
  }
  return false;
}

export type ChatTextSegment =
  | { type: 'text'; value: string }
  | { type: 'mention'; value: string }
  | { type: 'task'; value: string; taskRef: string };

/**
 * Tokenizes plain chat text into safe React segments for @mentions and #task references.
 */
export function parseChatSegments(text: string): ChatTextSegment[] {
  if (!text) return [];
  const regex = /(^|\s)(@[a-zA-Z0-9._-]{2,32}|#[a-zA-Z0-9_-]{2,40})/g;
  const segments: ChatTextSegment[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(text)) !== null) {
    const prefix = match[1];
    const token = match[2];
    const tokenStart = match.index + prefix.length;
    if (tokenStart > lastIndex) {
      segments.push({ type: 'text', value: text.slice(lastIndex, tokenStart) });
    }
    if (token.startsWith('@')) {
      segments.push({ type: 'mention', value: token });
    } else {
      segments.push({ type: 'task', value: token, taskRef: token.slice(1) });
    }
    lastIndex = tokenStart + token.length;
  }

  if (lastIndex < text.length) {
    segments.push({ type: 'text', value: text.slice(lastIndex) });
  }

  return segments;
}

/**
 * Builds the symmetric direct-message channel identifier for any two user IDs.
 */
export function getDmChannelId(userA: string, userB: string): string {
  const a = userA.trim();
  const b = userB.trim();
  const [first, second] = a < b ? [a, b] : [b, a];
  return `dm:${first}__${second}`;
}

/**
 * Parses the two participant user IDs from a DM channel identifier, or returns null.
 */
export function parseDmParticipants(channelId: string): [string, string] | null {
  if (!channelId.startsWith('dm:')) return null;
  const raw = channelId.slice(3);
  const parts = raw.split('__');
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
  if (!/^[a-zA-Z0-9_-]+$/.test(parts[0]) || !/^[a-zA-Z0-9_-]+$/.test(parts[1])) {
    return null;
  }
  return [parts[0], parts[1]];
}

/**
 * Verifies whether a user is allowed to read or send messages in the given channel.
 */
export function canAccessChannel(channelId: string, userId: string): boolean {
  if (!userId) return false;
  if (channelId === TEAM_CHANNEL_ID) return true;
  const participants = parseDmParticipants(channelId);
  if (!participants) return false;
  return participants[0] === userId || participants[1] === userId;
}

/**
 * Converts a channel ID into a safe single-segment storage folder name.
 */
export function toStorageChannelKey(channelId: string): string | null {
  if (channelId === TEAM_CHANNEL_ID) return TEAM_CHANNEL_ID;
  const participants = parseDmParticipants(channelId);
  if (!participants) return null;
  return `dm_${participants[0]}__${participants[1]}`;
}

/**
 * Sanitizes outgoing chat text cleanly and enforces the maximum length cap.
 */
export function sanitizeChatText(input: string): string {
  if (typeof input !== 'string') return '';
  return input.trim().slice(0, MAX_CHAT_MESSAGE_LENGTH);
}

/**
 * Merges incoming or optimistic chat messages with existing ones chronologically without duplicates.
 */
export function mergeChatMessages(
  existing: ChatMessage[],
  incoming: ChatMessage[]
): ChatMessage[] {
  const byId = new Map<string, ChatMessage>();
  for (const msg of existing) {
    if (msg?.id) byId.set(msg.id, msg);
  }
  for (const msg of incoming) {
    if (msg?.id) byId.set(msg.id, msg);
  }

  return Array.from(byId.values()).sort((a, b) => {
    if (a.createdAtMs !== b.createdAtMs) return a.createdAtMs - b.createdAtMs;
    return a.id.localeCompare(b.id);
  });
}

const CHAT_SEEN_KEY_PREFIX = 'tt_chat_last_seen_';

/**
 * Loads per-channel last-seen millisecond timestamps from localStorage for unread counts.
 */
export function loadChatLastSeenMap(userId: string): Record<string, number> {
  if (typeof window === 'undefined' || !userId) return {};
  try {
    const raw = window.localStorage.getItem(`${CHAT_SEEN_KEY_PREFIX}${userId}`);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const clean: Record<string, number> = {};
      for (const [k, v] of Object.entries(parsed)) {
        if (typeof v === 'number' && Number.isFinite(v)) {
          clean[k] = v;
        }
      }
      return clean;
    }
  } catch {
    // Ignore storage read errors
  }
  return {};
}

/**
 * Persists a channel's last-seen millisecond timestamp cleanly in localStorage.
 */
export function saveChatLastSeen(
  userId: string,
  channelId: string,
  timestampMs: number
): Record<string, number> {
  const map = loadChatLastSeenMap(userId);
  const current = map[channelId] ?? 0;
  map[channelId] = Math.max(current, timestampMs);
  if (typeof window !== 'undefined' && userId) {
    try {
      window.localStorage.setItem(`${CHAT_SEEN_KEY_PREFIX}${userId}`, JSON.stringify(map));
    } catch {
      // Ignore quota errors
    }
  }
  return map;
}

/**
 * Formats a message timestamp concisely in Asia/Kolkata timezone (HH:mm).
 */
export function formatChatTimeIST(createdAt: string): string {
  try {
    return new Intl.DateTimeFormat('en-IN', {
      timeZone: 'Asia/Kolkata',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    }).format(new Date(createdAt));
  } catch {
    return '';
  }
}

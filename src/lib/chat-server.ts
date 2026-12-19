import type { SupabaseClient } from '@supabase/supabase-js';
import {
  type ChatMessage,
  mergeChatMessages,
  toStorageChannelKey,
} from './chat';

const PROOFS_BUCKET = 'proofs';
const CHAT_PREFIX = 'chat-messages';
const MAX_IMMUTABLE_MSG_CACHE = 2000;
const CHANNEL_LIST_CACHE_TTL_MS = 4000;

const immutableMessageCache = new Map<string, ChatMessage>();
const channelListCache = new Map<string, { messages: ChatMessage[]; expiresAt: number }>();
const inFlightChannelLoads = new Map<string, Promise<ChatMessage[]>>();

function isTestEnv(): boolean {
  return Boolean(process.env.VITEST);
}

function setCachedMessage(path: string, msg: ChatMessage): void {
  if (immutableMessageCache.size >= MAX_IMMUTABLE_MSG_CACHE) {
    const oldestKey = immutableMessageCache.keys().next().value;
    if (oldestKey) immutableMessageCache.delete(oldestKey);
  }
  immutableMessageCache.set(path, msg);
}

export function clearServerChatCache(): void {
  immutableMessageCache.clear();
  channelListCache.clear();
  inFlightChannelLoads.clear();
}

function isValidStoredMessage(obj: unknown): obj is ChatMessage {
  if (!obj || typeof obj !== 'object') return false;
  const candidate = obj as Partial<ChatMessage>;
  return (
    typeof candidate.id === 'string' &&
    typeof candidate.channelId === 'string' &&
    typeof candidate.senderId === 'string' &&
    typeof candidate.senderName === 'string' &&
    typeof candidate.text === 'string' &&
    typeof candidate.createdAt === 'string' &&
    typeof candidate.createdAtMs === 'number'
  );
}

/**
 * Persists a single immutable chat message JSON file into private Supabase storage.
 */
export async function saveChatMessage(
  supabaseAdmin: SupabaseClient,
  message: ChatMessage
): Promise<{ ok: boolean; error?: string }> {
  const storageKey = toStorageChannelKey(message.channelId);
  if (!storageKey) {
    return { ok: false, error: 'Invalid chat channel identifier.' };
  }

  const paddedMs = String(Math.max(0, Math.floor(message.createdAtMs))).padStart(15, '0');
  const safeId = message.id.replace(/[^a-zA-Z0-9_-]/g, '');
  if (!safeId) {
    return { ok: false, error: 'Invalid message identifier.' };
  }

  const filePath = `${CHAT_PREFIX}/${storageKey}/${paddedMs}-${safeId}.json`;
  const body = Buffer.from(JSON.stringify(message), 'utf8');

  const { error } = await supabaseAdmin.storage
    .from(PROOFS_BUCKET)
    .upload(filePath, body, { contentType: 'application/json', upsert: true });

  if (error) {
    return { ok: false, error: error.message };
  }

  if (!isTestEnv()) {
    setCachedMessage(filePath, message);
    channelListCache.delete(storageKey);
  }

  return { ok: true };
}

/**
 * Loads recent messages for a chat channel in chronological order using cached immutable entries.
 */
export async function listChannelMessages(
  supabaseAdmin: SupabaseClient,
  channelId: string,
  limit: number = 80
): Promise<ChatMessage[]> {
  const storageKey = toStorageChannelKey(channelId);
  if (!storageKey) return [];

  const boundedLimit = Math.min(Math.max(1, Math.floor(limit)), 200);
  const now = Date.now();
  const useCache = !isTestEnv();

  if (useCache) {
    const cached = channelListCache.get(storageKey);
    if (cached && now < cached.expiresAt) {
      return cached.messages.slice(-boundedLimit);
    }
    const existingFlight = inFlightChannelLoads.get(`${storageKey}:${boundedLimit}`);
    if (existingFlight) {
      return await existingFlight;
    }
  }

  const runLoad = async (): Promise<ChatMessage[]> => {
    const folder = `${CHAT_PREFIX}/${storageKey}`;
    const { data: entries, error: listError } = await supabaseAdmin.storage
      .from(PROOFS_BUCKET)
      .list(folder, {
        limit: boundedLimit,
        sortBy: { column: 'name', order: 'desc' },
      });

    if (listError || !entries || entries.length === 0) {
      return [];
    }

    const jsonEntries = entries.filter((entry) => entry.name.endsWith('.json'));
    const loaded = await Promise.all(
      jsonEntries.map(async (entry): Promise<ChatMessage | null> => {
        const fullPath = `${folder}/${entry.name}`;
        if (useCache) {
          const hit = immutableMessageCache.get(fullPath);
          if (hit) return hit;
        }

        const { data: blob, error } = await supabaseAdmin.storage
          .from(PROOFS_BUCKET)
          .download(fullPath);
        if (error || !blob) return null;

        try {
          const raw = JSON.parse(await blob.text());
          if (!isValidStoredMessage(raw)) return null;
          if (useCache) setCachedMessage(fullPath, raw);
          return raw;
        } catch {
          return null;
        }
      })
    );

    const valid = mergeChatMessages(
      [],
      loaded.filter((m): m is ChatMessage => m !== null)
    );

    if (useCache) {
      channelListCache.set(storageKey, {
        messages: valid,
        expiresAt: Date.now() + CHANNEL_LIST_CACHE_TTL_MS,
      });
    }

    return valid.slice(-boundedLimit);
  };

  if (!useCache) {
    return await runLoad();
  }

  const flightKey = `${storageKey}:${boundedLimit}`;
  const promise = runLoad().finally(() => {
    inFlightChannelLoads.delete(flightKey);
  });
  inFlightChannelLoads.set(flightKey, promise);
  return await promise;
}

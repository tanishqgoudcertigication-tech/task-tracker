import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  canAccessChannel,
  getDmChannelId,
  MAX_CHAT_MESSAGE_LENGTH,
  mergeChatMessages,
  sanitizeChatText,
  TEAM_CHANNEL_ID,
  toStorageChannelKey,
  type ChatMessage,
} from '@/lib/chat';

const getUserMock = vi.fn();
const profileSingleMock = vi.fn();
const profilesNeqMock = vi.fn();
const storageUploadMock = vi.fn();
const storageListMock = vi.fn();
const storageDownloadMock = vi.fn();

const createClientMock = vi.fn((_url: string, key: string) => {
  if (key === 'anon-key') {
    return {
      auth: {
        getUser: getUserMock,
      },
    };
  }

  return {
    from: vi.fn((table: string) => {
      if (table === 'profiles') {
        return {
          select: vi.fn(() => ({
            eq: vi.fn(() => ({
              single: profileSingleMock,
            })),
            neq: vi.fn(() => ({
              limit: profilesNeqMock,
            })),
          })),
        };
      }
      return {};
    }),
    storage: {
      from: vi.fn(() => ({
        upload: storageUploadMock,
        list: storageListMock,
        download: storageDownloadMock,
      })),
    },
  };
});

vi.mock('@supabase/supabase-js', () => ({
  createClient: createClientMock,
}));

describe('team & immediate direct chat helpers and /api/chat route', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://example.supabase.co';
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon-key';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-key';

    storageUploadMock.mockResolvedValue({ error: null });
    storageListMock.mockResolvedValue({ data: [], error: null });
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it('builds symmetric DM channels, validates channel access, and merges messages without duplicates', () => {
    const ch1 = getDmChannelId('user-b', 'user-a');
    const ch2 = getDmChannelId('user-a', 'user-b');
    expect(ch1).toBe('dm:user-a__user-b');
    expect(ch1).toBe(ch2);

    expect(canAccessChannel(TEAM_CHANNEL_ID, 'user-c')).toBe(true);
    expect(canAccessChannel(ch1, 'user-a')).toBe(true);
    expect(canAccessChannel(ch1, 'user-b')).toBe(true);
    expect(canAccessChannel(ch1, 'user-c')).toBe(false);
    expect(canAccessChannel('dm:../secret__user-a', 'user-a')).toBe(false);

    expect(toStorageChannelKey(TEAM_CHANNEL_ID)).toBe('team');
    expect(toStorageChannelKey(ch1)).toBe('dm_user-a__user-b');
    expect(toStorageChannelKey('dm:../bad__user-a')).toBeNull();

    expect(sanitizeChatText('   hello team   ')).toBe('hello team');
    expect(sanitizeChatText('a'.repeat(MAX_CHAT_MESSAGE_LENGTH + 20))).toHaveLength(
      MAX_CHAT_MESSAGE_LENGTH
    );

    const m1: ChatMessage = {
      id: 'msg-1',
      channelId: ch1,
      senderId: 'user-a',
      senderName: 'Alice',
      recipientId: 'user-b',
      text: 'First',
      createdAt: '2026-12-07T10:00:00.000Z',
      createdAtMs: 1000,
    };
    const m2: ChatMessage = {
      ...m1,
      id: 'msg-2',
      text: 'Second',
      createdAtMs: 2000,
    };

    const merged = mergeChatMessages([m2], [m1, m2]);
    expect(merged.map((m) => m.id)).toEqual(['msg-1', 'msg-2']);
  });

  it('GET and POST /api/chat enforce channel permissions and persist team & DM messages', async () => {
    getUserMock.mockResolvedValue({
      data: { user: { id: 'tm-1', email: 'tm1@example.com' } },
      error: null,
    });
    profileSingleMock.mockImplementation(() =>
      Promise.resolve({
        data: {
          id: 'tm-1',
          name: 'Teammate One',
          role: 'teammate',
          email: 'tm1@example.com',
        },
        error: null,
      })
    );

    const { GET, POST } = await import('@/app/api/chat/route');

    // Reading someone else's DM returns 403
    const forbiddenGet = await GET(
      new Request('http://localhost:3000/api/chat?channelId=dm:other-a__other-b', {
        headers: { Authorization: 'Bearer valid-tm-jwt' },
      })
    );
    expect(forbiddenGet.status).toBe(403);

    // Sending empty text returns 400
    const emptyPost = await POST(
      new Request('http://localhost:3000/api/chat', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer valid-tm-jwt',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ channelId: 'team', text: '   ' }),
      })
    );
    expect(emptyPost.status).toBe(400);

    // Sending a DM to teammate-2 persists with matching channelId and recipientId
    profileSingleMock
      .mockResolvedValueOnce({
        data: {
          id: 'tm-1',
          name: 'Teammate One',
          role: 'teammate',
          email: 'tm1@example.com',
        },
        error: null,
      })
      .mockResolvedValueOnce({
        data: { id: 'tm-2' },
        error: null,
      });

    const dmChannel = getDmChannelId('tm-1', 'tm-2');
    const validPost = await POST(
      new Request('http://localhost:3000/api/chat', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer valid-tm-jwt',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          id: 'msg-client-123',
          channelId: dmChannel,
          text: 'Hey, did you check shelf 3?',
        }),
      })
    );
    const postBody = await validPost.json();

    expect(validPost.status).toBe(201);
    expect(postBody.message).toMatchObject({
      id: 'msg-client-123',
      channelId: dmChannel,
      senderId: 'tm-1',
      senderName: 'Teammate One',
      recipientId: 'tm-2',
      text: 'Hey, did you check shelf 3?',
    });
    expect(storageUploadMock).toHaveBeenCalledTimes(1);

    // Overview lists previews across team & DMs
    profilesNeqMock.mockResolvedValueOnce({
      data: [{ id: 'tm-2' }],
      error: null,
    });
    storageListMock
      .mockResolvedValueOnce({ data: [], error: null })
      .mockResolvedValueOnce({
        data: [{ name: '0001796658000000-msg-client-123.json' }],
        error: null,
      });
    storageDownloadMock.mockResolvedValueOnce({
      data: new Blob([JSON.stringify(postBody.message)]),
      error: null,
    });

    const overviewRes = await GET(
      new Request('http://localhost:3000/api/chat?overview=1', {
        headers: { Authorization: 'Bearer valid-tm-jwt' },
      })
    );
    const overviewBody = await overviewRes.json();

    expect(overviewRes.status).toBe(200);
    expect(overviewBody.previews).toHaveLength(2);
    expect(overviewBody.previews[1].lastMessage.text).toBe(
      'Hey, did you check shelf 3?'
    );
  });
});

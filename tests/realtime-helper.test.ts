import { describe, expect, it, vi } from 'vitest';
import type { RealtimeChannel, SupabaseClient } from '@supabase/supabase-js';
import {
  createFreshRealtimeChannel,
  nextRealtimeInstanceTag,
  safeSubscribeChannel,
  sendEphemeralBroadcast,
} from '@/lib/realtime-helper';

describe('realtime-helper crash prevention', () => {
  it('generates distinct instance tags for concurrent NotificationBellDropdown mounts', () => {
    const t1 = nextRealtimeInstanceTag();
    const t2 = nextRealtimeInstanceTag();
    const t3 = nextRealtimeInstanceTag();

    expect(t1).not.toBe(t2);
    expect(t2).not.toBe(t3);
  });

  it('removes lingering channel instances before creating a fresh RealtimeChannel', async () => {
    const oldChannel = { topic: 'realtime:tt-chat-team', joinedOnce: true } as RealtimeChannel;
    const freshChannel = { topic: 'realtime:tt-chat-team', joinedOnce: false } as RealtimeChannel;

    const removeChannel = vi.fn().mockResolvedValue('ok');
    const channel = vi.fn().mockReturnValue(freshChannel);
    const getChannels = vi.fn().mockReturnValue([oldChannel]);

    const mockClient = {
      getChannels,
      removeChannel,
      channel,
    } as unknown as SupabaseClient;

    const res = await createFreshRealtimeChannel(mockClient, 'tt-chat-team', {
      config: { broadcast: { self: false } },
    });

    expect(removeChannel).toHaveBeenCalledWith(oldChannel);
    expect(channel).toHaveBeenCalledWith('tt-chat-team', {
      config: { broadcast: { self: false } },
    });
    expect(res).toBe(freshChannel);
  });

  it('skips attaching callbacks if channel.joinedOnce is already true instead of throwing', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const onSpy = vi.fn();
    const subscribeSpy = vi.fn();

    const joinedChannel = {
      joinedOnce: true,
      on: onSpy,
      subscribe: subscribeSpy,
    } as unknown as RealtimeChannel;

    const okJoined = safeSubscribeChannel(joinedChannel, (ch) => {
      ch.on('postgres_changes' as never, {} as never, () => {});
    });
    expect(okJoined).toBe(false);
    expect(onSpy).not.toHaveBeenCalled();
    expect(subscribeSpy).not.toHaveBeenCalled();

    const freshChannel = {
      joinedOnce: false,
      on: onSpy,
      subscribe: subscribeSpy,
    } as unknown as RealtimeChannel;

    const okFresh = safeSubscribeChannel(freshChannel, (ch) => {
      ch.on('postgres_changes' as never, {} as never, () => {});
    });
    expect(okFresh).toBe(true);
    expect(onSpy).toHaveBeenCalledTimes(1);
    expect(subscribeSpy).toHaveBeenCalledTimes(1);

    warnSpy.mockRestore();
  });

  it('cleans up temporary channels after sendEphemeralBroadcast while preserving active subscriptions', async () => {
    const httpSend = vi.fn().mockResolvedValue({ success: true });
    const removeChannel = vi.fn().mockResolvedValue('ok');

    const tempChannel = {
      topic: 'realtime:tt-chat-user:u2',
      joinedOnce: false,
      httpSend,
    };

    const clientWithoutExisting = {
      getChannels: vi.fn().mockReturnValue([]),
      channel: vi.fn().mockReturnValue(tempChannel),
      removeChannel,
    } as unknown as SupabaseClient;

    await sendEphemeralBroadcast(clientWithoutExisting, 'tt-chat-user:u2', 'chat_message', {
      id: 'm1',
    });
    expect(httpSend).toHaveBeenCalledWith('chat_message', { id: 'm1' });
    expect(removeChannel).toHaveBeenCalledWith(tempChannel);

    removeChannel.mockClear();
    const existingActiveChannel = {
      topic: 'realtime:tt-chat-user:u1',
      joinedOnce: true,
      httpSend,
    };
    const clientWithExisting = {
      getChannels: vi.fn().mockReturnValue([existingActiveChannel]),
      channel: vi.fn().mockReturnValue(existingActiveChannel),
      removeChannel,
    } as unknown as SupabaseClient;

    await sendEphemeralBroadcast(clientWithExisting, 'tt-chat-user:u1', 'typing', {
      senderId: 'u1',
    });
    expect(removeChannel).not.toHaveBeenCalled();
  });
});

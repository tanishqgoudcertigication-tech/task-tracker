import type {
  RealtimeChannel,
  RealtimeChannelOptions,
  SupabaseClient,
} from '@supabase/supabase-js';

let uniqueChannelSeq = 0;

/**
 * Returns a monotonically increasing unique suffix for instance-scoped Realtime topics.
 */
export function nextRealtimeInstanceTag(): string {
  uniqueChannelSeq += 1;
  return `${Date.now().toString(36)}-${uniqueChannelSeq}`;
}

/**
 * Ensures any previously subscribed channel with the same topic is torn down cleanly
 * before creating a fresh RealtimeChannel, avoiding `cannot add ... after 'subscribe()'` errors.
 */
export async function createFreshRealtimeChannel(
  client: SupabaseClient,
  topicName: string,
  options?: RealtimeChannelOptions
): Promise<RealtimeChannel> {
  const existing = client
    .getChannels()
    .find((ch) => ch.topic === `realtime:${topicName}` || ch.topic === topicName);

  if (existing) {
    try {
      await client.removeChannel(existing);
    } catch {
      // Ignore cleanup errors during fast teardown/remount
    }
  }

  return client.channel(topicName, options);
}

/**
 * Safely subscribes to a RealtimeChannel only if not already joined, swallowing sync errors.
 */
export function safeSubscribeChannel(
  channel: RealtimeChannel,
  configure: (ch: RealtimeChannel) => void,
  onStatus?: (status: string) => void
): boolean {
  try {
    if (channel.joinedOnce) {
      return false;
    }
    configure(channel);
    channel.subscribe((status) => {
      onStatus?.(status);
    });
    return true;
  } catch (err) {
    console.warn('Realtime subscription skipped:', err);
    return false;
  }
}

/**
 * Sends a single Realtime HTTP broadcast event and cleans up temporary unsubscribed channels.
 */
export async function sendEphemeralBroadcast(
  client: SupabaseClient,
  topicName: string,
  event: string,
  payload: unknown
): Promise<void> {
  const hadExisting = client
    .getChannels()
    .some((ch) => ch.topic === `realtime:${topicName}` || ch.topic === topicName);
  const channel = client.channel(topicName);

  try {
    await channel.httpSend(event, payload);
  } catch {
    // Fallback persistence & polling still deliver messages cleanly
  } finally {
    if (!hadExisting && !channel.joinedOnce) {
      try {
        await client.removeChannel(channel);
      } catch {
        // Ignore cleanup errors
      }
    }
  }
}

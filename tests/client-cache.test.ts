import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearClientCache,
  coalesceRequest,
  getCachedValue,
  invalidateCachePrefixes,
  isCacheFresh,
  setCachedValue,
} from '@/lib/client-cache';

describe('client-cache helper', () => {
  beforeEach(() => {
    clearClientCache();
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    clearClientCache();
  });

  it('stores and retrieves cached values until TTL expiration', () => {
    setCachedValue('u1:today:2026-12-06', { count: 3 }, 5000);
    expect(getCachedValue<{ count: number }>('u1:today:2026-12-06')).toEqual({ count: 3 });

    vi.advanceTimersByTime(6000);
    expect(getCachedValue('u1:today:2026-12-06')).toBeNull();
  });

  it('invalidates matching prefixes without disturbing unrelated keys', () => {
    setCachedValue('u1:today:2026-12-06', { a: 1 });
    setCachedValue('u1:calendar:all', { b: 2 });
    setCachedValue('shared:users', { c: 3 });

    invalidateCachePrefixes(['today:', 'calendar:']);

    expect(getCachedValue('u1:today:2026-12-06')).toBeNull();
    expect(getCachedValue('u1:calendar:all')).toBeNull();
    expect(getCachedValue('shared:users')).toEqual({ c: 3 });

    clearClientCache();
    expect(getCachedValue('shared:users')).toBeNull();
  });

  it('tracks freshness maxAgeMs and coalesces concurrent identical requests', async () => {
    setCachedValue('u1:today:2026-12-08', { ok: true }, 60_000);
    expect(isCacheFresh('u1:today:2026-12-08', 20_000)).toBe(true);

    vi.advanceTimersByTime(25_000);
    expect(isCacheFresh('u1:today:2026-12-08', 20_000)).toBe(false);
    expect(isCacheFresh('u1:today:2026-12-08')).toBe(true);

    let calls = 0;
    const fetcher = vi.fn(async () => {
      calls += 1;
      return { items: [1, 2] };
    });

    const [a, b] = await Promise.all([
      coalesceRequest('shared:users:fetch', fetcher),
      coalesceRequest('shared:users:fetch', fetcher),
    ]);
    expect(calls).toBe(1);
    expect(a).toEqual({ items: [1, 2] });
    expect(b).toEqual({ items: [1, 2] });
  });
});

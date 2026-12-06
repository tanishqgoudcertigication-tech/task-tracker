import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearClientCache,
  getCachedValue,
  invalidateCachePrefixes,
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
});

interface CacheEntry<T> {
  value: T;
  createdAt: number;
  expiresAt: number;
}

const DEFAULT_TTL_MS = 60_000;
const store = new Map<string, CacheEntry<unknown>>();
const inFlightRequests = new Map<string, Promise<unknown>>();

/**
 * Retrieves a fresh cached value for fast stale-while-revalidate route switching.
 */
export function getCachedValue<T>(key: string): T | null {
  const entry = store.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    store.delete(key);
    return null;
  }
  return entry.value as T;
}

/**
 * Checks whether a cached entry exists and is within both its TTL and optional maxAgeMs.
 */
export function isCacheFresh(key: string, maxAgeMs?: number): boolean {
  const entry = store.get(key);
  if (!entry) return false;
  const now = Date.now();
  if (now > entry.expiresAt) {
    store.delete(key);
    return false;
  }
  if (maxAgeMs !== undefined && now - entry.createdAt > maxAgeMs) {
    return false;
  }
  return true;
}

/**
 * Stores a user-scoped snapshot in the in-memory client cache.
 */
export function setCachedValue<T>(
  key: string,
  value: T,
  ttlMs: number = DEFAULT_TTL_MS
): void {
  const now = Date.now();
  store.set(key, {
    value,
    createdAt: now,
    expiresAt: now + ttlMs,
  });
}

/**
 * Coalesces concurrent identical async requests into a single in-flight promise.
 */
export function coalesceRequest<T>(
  key: string,
  fetcher: () => Promise<T>
): Promise<T> {
  const existing = inFlightRequests.get(key) as Promise<T> | undefined;
  if (existing) {
    return existing;
  }

  const promise = fetcher().finally(() => {
    if (inFlightRequests.get(key) === promise) {
      inFlightRequests.delete(key);
    }
  });
  inFlightRequests.set(key, promise);
  return promise;
}

/**
 * Invalidates any cached keys matching one or more prefixes after mutations.
 */
export function invalidateCachePrefixes(prefixes: string[]): void {
  if (prefixes.length === 0) return;
  for (const key of store.keys()) {
    if (prefixes.some((prefix) => key.includes(prefix))) {
      store.delete(key);
    }
  }
  for (const key of inFlightRequests.keys()) {
    if (prefixes.some((prefix) => key.includes(prefix))) {
      inFlightRequests.delete(key);
    }
  }
}

/**
 * Clears all cached entries (called on sign-out or account switches).
 */
export function clearClientCache(): void {
  store.clear();
  inFlightRequests.clear();
}

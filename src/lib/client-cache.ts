interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

const DEFAULT_TTL_MS = 30_000;
const store = new Map<string, CacheEntry<unknown>>();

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
 * Stores a user-scoped snapshot in the in-memory client cache.
 */
export function setCachedValue<T>(
  key: string,
  value: T,
  ttlMs: number = DEFAULT_TTL_MS
): void {
  store.set(key, {
    value,
    expiresAt: Date.now() + ttlMs,
  });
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
}

/**
 * Clears all cached entries (called on sign-out or account switches).
 */
export function clearClientCache(): void {
  store.clear();
}

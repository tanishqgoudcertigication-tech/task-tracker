import { supabase, type Profile } from './supabase';
import {
  coalesceRequest,
  getCachedValue,
  isCacheFresh,
  setCachedValue,
} from './client-cache';

const USERS_CACHE_KEY = 'shared:users';

/**
 * Returns the active bearer access token, coalescing concurrent getSession() reads.
 */
export async function getAccessTokenCoalesced(): Promise<string | null> {
  return coalesceRequest('auth:access-token', async () => {
    const { data } = await supabase.auth.getSession();
    return data.session?.access_token ?? null;
  });
}

/**
 * Loads the team roster from fresh in-memory cache when available,
 * otherwise coalesces concurrent `/api/users` calls across mounted components.
 */
export async function fetchTeamUsersCached(
  accessToken?: string | null,
  maxAgeMs: number = 60_000
): Promise<Profile[]> {
  if (isCacheFresh(USERS_CACHE_KEY, maxAgeMs)) {
    const cached = getCachedValue<Profile[]>(USERS_CACHE_KEY);
    if (cached) return cached;
  }

  return coalesceRequest('shared:users:fetch', async () => {
    const token = accessToken ?? (await getAccessTokenCoalesced());
    if (!token) return getCachedValue<Profile[]>(USERS_CACHE_KEY) ?? [];

    const res = await fetch('/api/users', {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) {
      return getCachedValue<Profile[]>(USERS_CACHE_KEY) ?? [];
    }

    const data = await res.json().catch(() => ({}));
    if (Array.isArray(data.users)) {
      setCachedValue(USERS_CACHE_KEY, data.users, 60_000);
      return data.users as Profile[];
    }
    return getCachedValue<Profile[]>(USERS_CACHE_KEY) ?? [];
  });
}

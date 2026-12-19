import { createClient, SupabaseClient, User } from '@supabase/supabase-js';
import { NextResponse } from 'next/server';
import { ensureSystemCACerts } from './system-ca';
import { hashAuditValue } from './security';

const AUTH_CACHE_TTL_MS = 45_000;
const AUTH_CACHE_MAX_ENTRIES = 500;
const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type AuthVerifyResult = {
  user: User | null;
  profile: AuthenticatedProfile | null;
  errorResponse: NextResponse | null;
};

const sharedClients = new Map<string, SupabaseClient>();
const inFlightAuthVerifications = new Map<string, Promise<AuthVerifyResult>>();
const verifiedAuthCache = new Map<
  string,
  { user: User; profile: AuthenticatedProfile; expiresAt: number }
>();

function getSharedClient(url: string, key: string): SupabaseClient {
  if (process.env.VITEST) {
    return createClient(url, key, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
      },
    });
  }

  const cacheKey = `${url}::${key}`;
  const existing = sharedClients.get(cacheKey);
  if (existing) return existing;

  const client = createClient(url, key, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });
  sharedClients.set(cacheKey, client);
  return client;
}

function parseJwtClaims(token: string): { expMs: number; speculativeSub: string | null } {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) {
      return { expMs: Date.now() + AUTH_CACHE_TTL_MS, speculativeSub: null };
    }
    const payloadJson = Buffer.from(parts[1], 'base64url').toString('utf8');
    const payload = JSON.parse(payloadJson) as { exp?: number; sub?: string };
    const expMs =
      typeof payload.exp === 'number'
        ? payload.exp * 1000 - 30_000
        : Date.now() + AUTH_CACHE_TTL_MS;
    const speculativeSub =
      typeof payload.sub === 'string' && UUID_REGEX.test(payload.sub)
        ? payload.sub
        : null;
    return { expMs, speculativeSub };
  } catch {
    return { expMs: Date.now() + AUTH_CACHE_TTL_MS, speculativeSub: null };
  }
}

/**
 * Evicts any cached auth entries for a modified or deleted user immediately.
 */
export function invalidateAuthCacheForUser(userId: string): void {
  for (const [key, entry] of verifiedAuthCache.entries()) {
    if (entry.user.id === userId) {
      verifiedAuthCache.delete(key);
    }
  }
}

/**
 * Returns a Supabase client with admin privileges (Service Role Key).
 * MUST ONLY be called on the server.
 */
export function getSupabaseAdmin() {
  ensureSystemCACerts();
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!supabaseUrl) {
    console.error('Server configuration error: NEXT_PUBLIC_SUPABASE_URL is missing');
    throw new Error('Server is missing configuration');
  }

  if (!serviceRoleKey || serviceRoleKey === 'your-supabase-service-role-key-here') {
    console.error('Server configuration error: SUPABASE_SERVICE_ROLE_KEY is missing');
    throw new Error('Server is missing configuration');
  }

  return getSharedClient(supabaseUrl, serviceRoleKey);
}

export interface AuthenticatedProfile {
  id?: string;
  name?: string | null;
  role: string;
  email?: string | null;
}

/**
 * Verifies that the incoming request has a valid Supabase bearer token
 * belonging to any authenticated user with a profile row.
 */
export async function verifyAuthenticatedUser(
  request: Request
): Promise<{
  user: User | null;
  profile: AuthenticatedProfile | null;
  errorResponse: NextResponse | null;
}> {
  ensureSystemCACerts();
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  // 1. Verify environment configuration
  if (!supabaseUrl || !anonKey || !serviceRoleKey || serviceRoleKey === 'your-supabase-service-role-key-here') {
    if (!supabaseUrl) {
      console.error('Server configuration error: NEXT_PUBLIC_SUPABASE_URL is missing');
    }
    if (!anonKey) {
      console.error('Server configuration error: NEXT_PUBLIC_SUPABASE_ANON_KEY is missing');
    }
    if (!serviceRoleKey || serviceRoleKey === 'your-supabase-service-role-key-here') {
      console.error('Server configuration error: SUPABASE_SERVICE_ROLE_KEY is missing');
    }

    return {
      user: null,
      profile: null,
      errorResponse: NextResponse.json(
        { error: 'Server is missing configuration' },
        { status: 500 }
      ),
    };
  }

  // 2. Read token from Authorization header
  const authHeader = request.headers.get('Authorization') || request.headers.get('authorization');
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    console.error('Authorization check failed: Missing or malformed Authorization header');
    return {
      user: null,
      profile: null,
      errorResponse: NextResponse.json(
        { error: 'Missing authorization token.' },
        { status: 401 }
      ),
    };
  }

  const token = authHeader.replace(/^Bearer\s+/i, '').trim();
  if (!token) {
    console.error('Authorization check failed: Empty bearer token');
    return {
      user: null,
      profile: null,
      errorResponse: NextResponse.json(
        { error: 'Missing authorization token.' },
        { status: 401 }
      ),
    };
  }

  try {
    const isTest = Boolean(process.env.VITEST);
    const cacheKey = isTest ? '' : hashAuditValue(token);
    if (!isTest) {
      const cached = verifiedAuthCache.get(cacheKey);
      if (cached && Date.now() < cached.expiresAt) {
        return {
          user: cached.user,
          profile: cached.profile,
          errorResponse: null,
        };
      }
      verifiedAuthCache.delete(cacheKey);

      const existingFlight = inFlightAuthVerifications.get(cacheKey);
      if (existingFlight) {
        return await existingFlight;
      }
    }

    const executeVerification = async (): Promise<AuthVerifyResult> => {
      const anonClient = getSharedClient(supabaseUrl, anonKey);
      const adminClient = getSharedClient(supabaseUrl, serviceRoleKey);
      const { expMs, speculativeSub } = parseJwtClaims(token);

      // Speculatively start profile read in parallel ONLY when token carries a UUID sub;
      // strictly verify verifiedUser.id === speculativeSub before trusting the row.
      const speculativeProfilePromise = speculativeSub
        ? adminClient
            .from('profiles')
            .select('id, name, role, email')
            .eq('id', speculativeSub)
            .single()
        : Promise.resolve(null);

      const [{ data: { user }, error: userError }, speculativeProfileRes] =
        await Promise.all([
          anonClient.auth.getUser(token),
          speculativeProfilePromise,
        ]);

      if (userError || !user) {
        console.error('Token verification failed:', userError?.message || 'No user returned for token');
        return {
          user: null,
          profile: null,
          errorResponse: NextResponse.json(
            { error: 'Invalid or expired session token.' },
            { status: 401 }
          ),
        };
      }

      let profile: AuthenticatedProfile | null = null;
      let profileErrorMessage: string | null = null;

      if (
        speculativeSub &&
        user.id === speculativeSub &&
        speculativeProfileRes &&
        !speculativeProfileRes.error &&
        speculativeProfileRes.data
      ) {
        profile = speculativeProfileRes.data as AuthenticatedProfile;
      } else {
        const { data: fetchedProfile, error: profileError } = await adminClient
          .from('profiles')
          .select('id, name, role, email')
          .eq('id', user.id)
          .single();
        profile = (fetchedProfile as AuthenticatedProfile | null) ?? null;
        profileErrorMessage = profileError?.message || null;
      }

      if (!profile) {
        console.error('Failed to read profile for user:', profileErrorMessage || 'Profile missing');
        return {
          user: null,
          profile: null,
          errorResponse: NextResponse.json(
            { error: 'User profile not found.' },
            { status: 403 }
          ),
        };
      }

      if (!isTest) {
        if (verifiedAuthCache.size >= AUTH_CACHE_MAX_ENTRIES) {
          const firstKey = verifiedAuthCache.keys().next().value;
          if (firstKey) verifiedAuthCache.delete(firstKey);
        }
        const expiresAt = Math.min(Date.now() + AUTH_CACHE_TTL_MS, expMs);
        if (expiresAt > Date.now()) {
          verifiedAuthCache.set(cacheKey, {
            user,
            profile,
            expiresAt,
          });
        }
      }

      return {
        user,
        profile,
        errorResponse: null,
      };
    };

    if (isTest) {
      return await executeVerification();
    }

    const flightPromise = executeVerification().finally(() => {
      inFlightAuthVerifications.delete(cacheKey);
    });
    inFlightAuthVerifications.set(cacheKey, flightPromise);
    return await flightPromise;
  } catch (err: unknown) {
    console.error('Unexpected error in verifyAuthenticatedUser:', err);
    const msg = err instanceof Error ? err.message : 'Authentication verification failed.';
    return {
      user: null,
      profile: null,
      errorResponse: NextResponse.json({ error: msg }, { status: 500 }),
    };
  }
}

/**
 * Verifies that the incoming request has a valid Supabase bearer token
 * belonging to a user with profile role 'admin'.
 */
export async function verifyAdminUser(
  request: Request
): Promise<{ user: User | null; errorResponse: NextResponse | null }> {
  const { user, profile, errorResponse } = await verifyAuthenticatedUser(request);

  if (errorResponse || !user) {
    // Preserve status 403 "Admins only" if profile lookup failed cleanly inside verifyAuthenticatedUser
    if (errorResponse?.status === 403) {
      return {
        user: null,
        errorResponse: NextResponse.json({ error: 'Admins only' }, { status: 403 }),
      };
    }
    return { user: null, errorResponse };
  }

  if (profile?.role !== 'admin') {
    console.error(`Forbidden: User ${user.id} has role "${profile?.role}", required: "admin"`);
    return {
      user: null,
      errorResponse: NextResponse.json(
        { error: 'Admins only' },
        { status: 403 }
      ),
    };
  }

  return { user, errorResponse: null };
}

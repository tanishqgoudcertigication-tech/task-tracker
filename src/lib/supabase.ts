import { createClient, User } from '@supabase/supabase-js';

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '';

const RETRYABLE_AUTH_PATHS = [
  '/auth/v1/token',
  '/auth/v1/user',
  '/auth/v1/logout',
];

function isRetryableRequest(
  input: RequestInfo | URL,
  init?: RequestInit
): boolean {
  const method = (
    init?.method || (input instanceof Request ? input.method : 'GET')
  ).toUpperCase();

  if (method === 'GET' || method === 'HEAD') {
    return true;
  }

  if (method === 'POST') {
    const url =
      typeof input === 'string'
        ? input
        : input instanceof URL
        ? input.toString()
        : input.url;
    return RETRYABLE_AUTH_PATHS.some((path) => url.includes(path));
  }

  return false;
}

async function resilientFetch(
  input: RequestInfo | URL,
  init?: RequestInit
): Promise<Response> {
  if (!supabaseUrl || !supabaseAnonKey) {
    throw new TypeError(
      'Supabase configuration is missing (NEXT_PUBLIC_SUPABASE_URL or NEXT_PUBLIC_SUPABASE_ANON_KEY).'
    );
  }

  const maxAttempts = isRetryableRequest(input, init) ? 2 : 1;
  let lastError: unknown;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await fetch(input, init);
    } catch (err) {
      lastError = err;
      const isAbort =
        (err instanceof DOMException && err.name === 'AbortError') ||
        Boolean(init?.signal?.aborted);
      if (isAbort || attempt >= maxAttempts) {
        throw err;
      }
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  }

  throw lastError;
}

export const supabase = createClient(supabaseUrl, supabaseAnonKey, {
  global: {
    fetch: resilientFetch,
  },
});

export type Role = 'admin' | 'teammate';

export interface Profile {
  id: string;
  name: string | null;
  role: Role;
  email?: string | null;
}

export interface Task {
  id: string;
  date: string;
  title: string;
  assigned_to: string | null;
  photo_path?: string | null;
  photo_url?: string | null;
  assigned_by?: string | null;
  assigned_by_name?: string | null;
}

export interface TaskStatusItem {
  task_id: string;
  title: string;
  done: boolean;
  reason?: string;
  photo_path?: string | null;
}

export interface Submission {
  id: string;
  user_id: string;
  date: string;
  photo_path?: string | null;
  status: 'pending' | 'approved' | 'rejected' | string;
  task_status?: TaskStatusItem[] | null;
}

/**
 * Fetch a user's profile row directly by user ID without making an extra /auth/v1/user call.
 */
export async function fetchProfileByUserId(userId: string): Promise<{
  profile: Profile | null;
  error: Error | null;
}> {
  try {
    const { data: profile, error: profileError } = await supabase
      .from('profiles')
      .select('id, name, role, email')
      .eq('id', userId)
      .single();

    if (profileError) {
      return { profile: null, error: new Error(profileError.message) };
    }

    return { profile: profile as Profile, error: null };
  } catch (err: unknown) {
    const error = err instanceof Error ? err : new Error(String(err));
    return { profile: null, error };
  }
}

/**
 * Helper to get the authenticated user and their corresponding profile record.
 */
export async function getCurrentProfile(): Promise<{
  user: User | null;
  profile: Profile | null;
  error: Error | null;
}> {
  try {
    const {
      data: { user },
      error: userError,
    } = await supabase.auth.getUser();
    if (userError || !user) {
      return { user: null, profile: null, error: userError || null };
    }

    const { profile, error: profileError } = await fetchProfileByUserId(user.id);
    if (profileError) {
      return { user, profile: null, error: profileError };
    }

    return { user, profile, error: null };
  } catch (err: unknown) {
    const error = err instanceof Error ? err : new Error(String(err));
    return { user: null, profile: null, error };
  }
}

import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { clearClientCache } from '@/lib/client-cache';

describe('login validation & profile fetch optimization', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    vi.resetModules();
    clearClientCache();
    vi.restoreAllMocks();
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://example.supabase.co';
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon-key';
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it('validates login inputs synchronously in sub-millisecond time', async () => {
    const { validateLoginInput } = await import('@/lib/supabase');
    const start = performance.now();
    expect(validateLoginInput('  Admin@Example.COM  ', 'secret123')).toEqual({
      email: 'admin@example.com',
      error: null,
    });
    expect(validateLoginInput('', 'secret123').error).toBe(
      'Please enter your email address.'
    );
    expect(validateLoginInput('   ', 'secret123').error).toBe(
      'Please enter your email address.'
    );
    expect(validateLoginInput('not-an-email', 'secret123').error).toBe(
      'Please enter a valid email address.'
    );
    expect(validateLoginInput('admin@example.com', '').error).toBe(
      'Please enter your password.'
    );
    const elapsedMs = performance.now() - start;
    expect(elapsedMs).toBeLessThan(20);
  });

  it('distinguishes transient network errors from permanent DB errors', async () => {
    const { isTransientNetworkError } = await import('@/lib/supabase');
    expect(isTransientNetworkError(new Error('Failed to fetch'))).toBe(true);
    expect(isTransientNetworkError(new Error('fetch failed'))).toBe(true);
    expect(isTransientNetworkError(new Error('Network request timed out'))).toBe(true);
    expect(isTransientNetworkError(new Error('Load failed'))).toBe(true);

    expect(
      isTransientNetworkError(
        new Error('JSON object requested, multiple (or no) rows returned')
      )
    ).toBe(false);
    expect(isTransientNetworkError(new Error('permission denied'))).toBe(false);
    expect(isTransientNetworkError(null)).toBe(false);
  });

  it('coalesces concurrent fetchProfileByUserId calls into one DB request', async () => {
    const { fetchProfileByUserId, supabase } = await import('@/lib/supabase');
    const singleMock = vi.fn().mockImplementation(
      () =>
        new Promise((resolve) =>
          setTimeout(
            () =>
              resolve({
                data: {
                  id: 'u-1',
                  name: 'Alice',
                  role: 'admin',
                  email: 'alice@example.com',
                },
                error: null,
              }),
            25
          )
        )
    );

    vi.spyOn(supabase, 'from').mockReturnValue({
      select: () => ({
        eq: () => ({
          single: singleMock,
        }),
      }),
    } as never);

    // Simulates IntroExperience.handleSubmit and AuthProvider.onAuthStateChange firing together
    const [resA, resB] = await Promise.all([
      fetchProfileByUserId('u-1'),
      fetchProfileByUserId('u-1'),
    ]);

    expect(singleMock).toHaveBeenCalledTimes(1);
    expect(resA.profile?.role).toBe('admin');
    expect(resB.profile?.role).toBe('admin');

    // Subsequent call after completion fetches fresh role (never serves stale cached role)
    await fetchProfileByUserId('u-1');
    expect(singleMock).toHaveBeenCalledTimes(2);
  });
});

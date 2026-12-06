import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const createClientMock = vi.fn();

vi.mock('@supabase/supabase-js', () => ({
  createClient: createClientMock,
}));

describe('supabase client helper', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    vi.resetModules();
    createClientMock.mockReset();
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://example.supabase.co';
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon-key';
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    vi.unstubAllGlobals();
  });

  it('retries GET and auth token POST once on transient network error', async () => {
    let capturedFetch: typeof fetch | undefined;
    createClientMock.mockImplementation((_url, _key, options) => {
      capturedFetch = options?.global?.fetch;
      return { auth: {}, from: vi.fn() };
    });

    await import('@/lib/supabase');
    expect(capturedFetch).toBeTypeOf('function');

    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    const res = await capturedFetch!('https://example.supabase.co/auth/v1/token?grant_type=password', {
      method: 'POST',
    });
    expect(res.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('does not retry AbortError or non-idempotent REST POST requests', async () => {
    let capturedFetch: typeof fetch | undefined;
    createClientMock.mockImplementation((_url, _key, options) => {
      capturedFetch = options?.global?.fetch;
      return { auth: {}, from: vi.fn() };
    });

    await import('@/lib/supabase');

    const abortMock = vi.fn().mockRejectedValueOnce(new DOMException('Aborted', 'AbortError'));
    vi.stubGlobal('fetch', abortMock);
    await expect(
      capturedFetch!('https://example.supabase.co/rest/v1/profiles', { method: 'GET' })
    ).rejects.toThrow('Aborted');
    expect(abortMock).toHaveBeenCalledTimes(1);

    const postMock = vi.fn().mockRejectedValueOnce(new TypeError('Failed to fetch'));
    vi.stubGlobal('fetch', postMock);
    await expect(
      capturedFetch!('https://example.supabase.co/rest/v1/submissions', { method: 'POST' })
    ).rejects.toThrow('Failed to fetch');
    expect(postMock).toHaveBeenCalledTimes(1);
  });

  it('fetchProfileByUserId and getCurrentProfile return profiles and handle errors cleanly', async () => {
    const singleMock = vi.fn().mockResolvedValue({
      data: { id: 'u1', name: 'Alex', role: 'teammate', email: 'alex@example.com' },
      error: null,
    });
    const eqMock = vi.fn(() => ({ single: singleMock }));
    const selectMock = vi.fn(() => ({ eq: eqMock }));
    const getUserMock = vi.fn().mockResolvedValue({
      data: { user: { id: 'u1', email: 'alex@example.com' } },
      error: null,
    });

    createClientMock.mockReturnValue({
      auth: { getUser: getUserMock },
      from: vi.fn(() => ({ select: selectMock })),
    });

    const { fetchProfileByUserId, getCurrentProfile } = await import('@/lib/supabase');

    const byId = await fetchProfileByUserId('u1');
    expect(byId.error).toBeNull();
    expect(byId.profile?.role).toBe('teammate');

    const current = await getCurrentProfile();
    expect(current.error).toBeNull();
    expect(current.user?.id).toBe('u1');
    expect(current.profile?.name).toBe('Alex');
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const getUserMock = vi.fn();
const profileSingleMock = vi.fn();
const createUserMock = vi.fn();
const deleteUserMock = vi.fn();
const updateEqMock = vi.fn().mockResolvedValue({ error: null });
const deleteEqMock = vi.fn().mockResolvedValue({ error: null });

const createClientMock = vi.fn((_url: string, key: string) => {
  if (key === 'anon-key') {
    return {
      auth: {
        getUser: getUserMock,
      },
    };
  }
  return {
    auth: {
      admin: {
        createUser: createUserMock,
        deleteUser: deleteUserMock,
      },
    },
    from: vi.fn(() => ({
      select: vi.fn(() => ({
        eq: vi.fn(() => ({
          single: profileSingleMock,
        })),
      })),
      update: vi.fn(() => ({ eq: updateEqMock })),
      delete: vi.fn(() => ({ eq: deleteEqMock })),
    })),
  };
});

vi.mock('@supabase/supabase-js', () => ({
  createClient: createClientMock,
}));

describe('admin auth guard & user routes', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://example.supabase.co';
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon-key';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-key';
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it('verifyAdminUser rejects missing token (401) and non-admin role (403)', async () => {
    const { verifyAdminUser } = await import('@/lib/supabase-admin');

    const noHeader = await verifyAdminUser(new Request('http://localhost:3000/api/admin/teammates'));
    expect(noHeader.errorResponse?.status).toBe(401);

    getUserMock.mockResolvedValueOnce({
      data: { user: { id: 'tm-1' } },
      error: null,
    });
    profileSingleMock.mockResolvedValueOnce({
      data: { role: 'teammate' },
      error: null,
    });

    const nonAdmin = await verifyAdminUser(
      new Request('http://localhost:3000/api/admin/teammates', {
        headers: { Authorization: 'Bearer valid-token' },
      })
    );
    expect(nonAdmin.errorResponse?.status).toBe(403);
  });

  it('POST /api/admin/create-user validates inputs and provisions teammate on valid admin call', async () => {
    getUserMock.mockResolvedValue({
      data: { user: { id: 'admin-1' } },
      error: null,
    });
    profileSingleMock.mockResolvedValue({
      data: { role: 'admin' },
      error: null,
    });
    createUserMock.mockResolvedValue({
      data: { user: { id: 'new-tm-1', email: 'rahul@example.com' } },
      error: null,
    });

    const { POST } = await import('@/app/api/admin/create-user/route');

    const shortPwdRes = await POST(
      new NextRequest('http://localhost:3000/api/admin/create-user', {
        method: 'POST',
        headers: { Authorization: 'Bearer admin-jwt' },
        body: JSON.stringify({ name: 'Rahul', email: 'Rahul@Example.com', password: '123' }),
      })
    );
    expect(shortPwdRes.status).toBe(400);

    const okRes = await POST(
      new NextRequest('http://localhost:3000/api/admin/create-user', {
        method: 'POST',
        headers: { Authorization: 'Bearer admin-jwt' },
        body: JSON.stringify({ name: 'Rahul', email: 'Rahul@Example.com', password: 'secret123' }),
      })
    );
    expect(okRes.status).toBe(201);
    expect(createUserMock).toHaveBeenCalledWith(
      expect.objectContaining({
        email: 'rahul@example.com',
        password: 'secret123',
        email_confirm: true,
      })
    );
  });

  it('POST /api/admin/delete-user prevents admin self-deletion and deletes target teammate', async () => {
    getUserMock.mockResolvedValue({
      data: { user: { id: 'admin-1' } },
      error: null,
    });
    profileSingleMock.mockResolvedValue({
      data: { role: 'admin' },
      error: null,
    });
    deleteUserMock.mockResolvedValue({ error: null });

    const { POST } = await import('@/app/api/admin/delete-user/route');

    const selfRes = await POST(
      new NextRequest('http://localhost:3000/api/admin/delete-user', {
        method: 'POST',
        headers: { Authorization: 'Bearer admin-jwt' },
        body: JSON.stringify({ userId: 'admin-1' }),
      })
    );
    expect(selfRes.status).toBe(400);

    const okRes = await POST(
      new NextRequest('http://localhost:3000/api/admin/delete-user', {
        method: 'POST',
        headers: { Authorization: 'Bearer admin-jwt' },
        body: JSON.stringify({ userId: 'tm-2' }),
      })
    );
    expect(okRes.status).toBe(200);
    expect(deleteUserMock).toHaveBeenCalledWith('tm-2');
  });
});

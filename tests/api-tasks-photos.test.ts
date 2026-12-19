import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const getUserMock = vi.fn();
const profileSingleMock = vi.fn();
const profilesOrderMock = vi.fn();
const taskSelectSingleMock = vi.fn();
const tasksInsertSelectMock = vi.fn();
const tasksDeleteEqMock = vi.fn();
const storageUploadMock = vi.fn();
const storageListMock = vi.fn();
const storageDownloadMock = vi.fn();
const storageRemoveMock = vi.fn();
const storageCreateSignedUrlMock = vi.fn();
const storageCreateSignedUrlsMock = vi.fn();

const createClientMock = vi.fn((_url: string, key: string) => {
  if (key === 'anon-key') {
    return {
      auth: {
        getUser: getUserMock,
      },
    };
  }

  return {
    from: vi.fn((table: string) => {
      if (table === 'profiles') {
        return {
          select: vi.fn((cols: string) => {
            if (cols.includes('role') && cols.includes('email') && cols.includes('name')) {
              return {
                eq: vi.fn(() => ({
                  single: profileSingleMock,
                })),
                order: profilesOrderMock,
              };
            }
            return {
              eq: vi.fn(() => ({
                single: taskSelectSingleMock,
              })),
            };
          }),
        };
      }

      // tasks table
      return {
        insert: vi.fn(() => ({
          select: tasksInsertSelectMock,
        })),
        delete: vi.fn(() => ({
          eq: tasksDeleteEqMock,
        })),
      };
    }),
    storage: {
      from: vi.fn(() => ({
        upload: storageUploadMock,
        list: storageListMock,
        download: storageDownloadMock,
        remove: storageRemoveMock,
        createSignedUrl: storageCreateSignedUrlMock,
        createSignedUrls: storageCreateSignedUrlsMock,
      })),
    },
  };
});

vi.mock('@supabase/supabase-js', () => ({
  createClient: createClientMock,
}));

describe('open task assignment & task/completion photo APIs', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://example.supabase.co';
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon-key';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-key';

    storageUploadMock.mockResolvedValue({ error: null });
    storageRemoveMock.mockResolvedValue({ error: null });
    storageCreateSignedUrlMock.mockResolvedValue({
      data: { signedUrl: 'https://signed.example/photo.png' },
      error: null,
    });
    storageCreateSignedUrlsMock.mockResolvedValue({
      data: [{ path: 'assigned/u1/pic.png', signedUrl: 'https://signed.example/pic.png', error: null }],
      error: null,
    });
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it('photo validation helpers accept valid images and reject unsafe types/sizes/paths', async () => {
    const {
      validatePhotoFile,
      extensionForMimeType,
      isSafeProofPath,
      isPdfUrlOrPath,
      MAX_PHOTO_BYTES,
    } = await import('@/lib/photos');

    expect(validatePhotoFile({ type: 'image/png', size: 1024 })).toBeNull();
    expect(validatePhotoFile({ type: 'image/webp', size: 2048 })).toBeNull();
    expect(validatePhotoFile({ type: 'application/pdf', size: 512 })).toBeNull();
    expect(validatePhotoFile({ type: '', size: 512, name: 'sop.pdf' })).toBeNull();
    expect(validatePhotoFile({ type: 'image/svg+xml', size: 512 })).toMatch(/JPG, PNG, WebP, GIF, or PDF/i);
    expect(validatePhotoFile({ type: 'image/jpeg', size: 0 })).toMatch(/empty/i);
    expect(validatePhotoFile({ type: 'image/png', size: MAX_PHOTO_BYTES + 1 })).toMatch(/5 MB/i);

    expect(extensionForMimeType('image/jpeg')).toBe('jpg');
    expect(extensionForMimeType('image/png')).toBe('png');
    expect(extensionForMimeType('application/pdf')).toBe('pdf');

    expect(isSafeProofPath('assigned/user-1/photo.jpg')).toBe(true);
    expect(isSafeProofPath('completed/user-1/task-2.png')).toBe(true);
    expect(isSafeProofPath('assigned/user-1/manual.pdf')).toBe(true);
    expect(isSafeProofPath('../secret.png')).toBe(false);
    expect(isSafeProofPath('/assigned/user-1/photo.jpg')).toBe(false);
    expect(isSafeProofPath('other-folder/photo.jpg')).toBe(false);

    expect(isPdfUrlOrPath('https://signed.example/proofs/assigned/u1/doc.pdf?token=abc')).toBe(true);
    expect(isPdfUrlOrPath('https://signed.example/proofs/assigned/u1/pic.png?token=abc')).toBe(false);
  });

  it('verifyAuthenticatedUser allows teammates and returns profile', async () => {
    getUserMock.mockResolvedValueOnce({
      data: { user: { id: 'tm-1', email: 'tm@example.com' } },
      error: null,
    });
    profileSingleMock.mockResolvedValueOnce({
      data: { id: 'tm-1', name: 'Teammate One', role: 'teammate', email: 'tm@example.com' },
      error: null,
    });

    const { verifyAuthenticatedUser } = await import('@/lib/supabase-admin');
    const result = await verifyAuthenticatedUser(
      new Request('http://localhost:3000/api/users', {
        headers: { Authorization: 'Bearer valid-tm-jwt' },
      })
    );

    expect(result.errorResponse).toBeNull();
    expect(result.profile?.role).toBe('teammate');
    expect(result.user?.id).toBe('tm-1');
  });

  it('GET /api/users lets any authenticated teammate fetch the full team roster', async () => {
    getUserMock.mockResolvedValueOnce({
      data: { user: { id: 'tm-1', email: 'tm@example.com' } },
      error: null,
    });
    profileSingleMock.mockResolvedValueOnce({
      data: { id: 'tm-1', name: 'Teammate One', role: 'teammate', email: 'tm@example.com' },
      error: null,
    });
    profilesOrderMock.mockResolvedValueOnce({
      data: [
        { id: 'admin-1', name: 'Lead Admin', role: 'admin', email: 'admin@example.com' },
        { id: 'tm-1', name: 'Teammate One', role: 'teammate', email: 'tm@example.com' },
      ],
      error: null,
    });

    const { GET } = await import('@/app/api/users/route');
    const res = await GET(
      new Request('http://localhost:3000/api/users', {
        headers: { Authorization: 'Bearer valid-tm-jwt' },
      })
    );
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.users).toHaveLength(2);
  });

  it('POST /api/photos/upload validates image type and uploads to proofs bucket', async () => {
    getUserMock.mockResolvedValue({
      data: { user: { id: 'tm-1', email: 'tm@example.com' } },
      error: null,
    });
    profileSingleMock.mockResolvedValue({
      data: { id: 'tm-1', name: 'Teammate One', role: 'teammate', email: 'tm@example.com' },
      error: null,
    });

    const { POST } = await import('@/app/api/photos/upload/route');

    const badForm = new FormData();
    badForm.append('file', new File(['hello'], 'doc.txt', { type: 'text/plain' }));
    badForm.append('kind', 'assigned');

    const badRes = await POST(
      new Request('http://localhost:3000/api/photos/upload', {
        method: 'POST',
        headers: { Authorization: 'Bearer valid-tm-jwt' },
        body: badForm,
      })
    );
    expect(badRes.status).toBe(400);

    // Reject disguised script/text pretending to be image/png (magic-byte mismatch)
    const spoofedForm = new FormData();
    spoofedForm.append('file', new File(['<script>alert(1)</script>'], 'xss.png', { type: 'image/png' }));
    spoofedForm.append('kind', 'assigned');
    const spoofedRes = await POST(
      new Request('http://localhost:3000/api/photos/upload', {
        method: 'POST',
        headers: { Authorization: 'Bearer valid-tm-jwt' },
        body: spoofedForm,
      })
    );
    expect(spoofedRes.status).toBe(400);

    // Valid PNG magic header bytes
    const validPng = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01]);
    const goodForm = new FormData();
    goodForm.append('file', new File([validPng], 'proof.png', { type: 'image/png' }));
    goodForm.append('kind', 'completed');
    goodForm.append('taskId', 'task-42');

    const goodRes = await POST(
      new Request('http://localhost:3000/api/photos/upload', {
        method: 'POST',
        headers: { Authorization: 'Bearer valid-tm-jwt' },
        body: goodForm,
      })
    );
    const goodBody = await goodRes.json();

    expect(goodRes.status).toBe(201);
    expect(goodBody.path).toMatch(/^completed\/tm-1\/task-42-.*\.png$/);
    expect(goodBody.signedUrl).toBe('https://signed.example/photo.png');
    expect(storageUploadMock).toHaveBeenCalledTimes(1);

    // Reject disguised HTML pretending to be application/pdf
    const fakePdfForm = new FormData();
    fakePdfForm.append('file', new File(['<html><script>alert(1)</script></html>'], 'fake.pdf', { type: 'application/pdf' }));
    fakePdfForm.append('kind', 'assigned');
    const fakePdfRes = await POST(
      new Request('http://localhost:3000/api/photos/upload', {
        method: 'POST',
        headers: { Authorization: 'Bearer valid-tm-jwt' },
        body: fakePdfForm,
      })
    );
    expect(fakePdfRes.status).toBe(400);

    // Accept authentic PDF bytes (%PDF- header), including OS folder drop with empty MIME
    const validPdfBytes = new TextEncoder().encode('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj');
    const goodPdfForm = new FormData();
    goodPdfForm.append('file', new File([validPdfBytes], 'sop.pdf', { type: '' }));
    goodPdfForm.append('kind', 'assigned');
    const goodPdfRes = await POST(
      new Request('http://localhost:3000/api/photos/upload', {
        method: 'POST',
        headers: { Authorization: 'Bearer valid-tm-jwt' },
        body: goodPdfForm,
      })
    );
    const goodPdfBody = await goodPdfRes.json();

    expect(goodPdfRes.status).toBe(201);
    expect(goodPdfBody.path).toMatch(/^assigned\/tm-1\/.*\.pdf$/);
    expect(goodPdfBody.signedUrl).toBe('https://signed.example/photo.png');
  });

  it('POST /api/tasks lets a teammate assign a task with photo to anyone & enforces creator/admin on DELETE', async () => {
    getUserMock.mockResolvedValue({
      data: { user: { id: 'tm-1', email: 'tm1@example.com' } },
      error: null,
    });
    profileSingleMock.mockResolvedValue({
      data: { id: 'tm-1', name: 'Teammate One', role: 'teammate', email: 'tm1@example.com' },
      error: null,
    });
    taskSelectSingleMock.mockResolvedValue({
      data: { id: 'admin-1' },
      error: null,
    });
    tasksInsertSelectMock.mockResolvedValue({
      data: [
        {
          id: 'task-99',
          date: '2026-12-06',
          title: 'Restock display shelf',
          assigned_to: 'admin-1',
        },
      ],
      error: null,
    });

    const { POST, DELETE } = await import('@/app/api/tasks/route');

    // Teammate creates task assigned to admin-1 with reference photo
    const createRes = await POST(
      new Request('http://localhost:3000/api/tasks', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer valid-tm-jwt',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          title: 'Restock display shelf',
          date: '2026-12-06',
          assignedTo: 'admin-1',
          photoPath: 'assigned/tm-1/shelf.png',
        }),
      })
    );
    const createBody = await createRes.json();

    expect(createRes.status).toBe(201);
    expect(createBody.count).toBe(1);
    expect(createBody.tasks[0].photo_path).toBe('assigned/tm-1/shelf.png');
    expect(createBody.tasks[0].assigned_by).toBe('tm-1');
    expect(createBody.tasks[0].assigned_by_name).toBe('Teammate One');
    expect(storageUploadMock).toHaveBeenCalled();

    // Another teammate trying to delete tm-1's task gets 403
    getUserMock.mockResolvedValueOnce({
      data: { user: { id: 'tm-other', email: 'other@example.com' } },
      error: null,
    });
    profileSingleMock.mockResolvedValueOnce({
      data: { id: 'tm-other', name: 'Other', role: 'teammate', email: 'other@example.com' },
      error: null,
    });
    storageListMock.mockResolvedValueOnce({
      data: [{ name: 'task-99.json' }],
      error: null,
    });
    storageDownloadMock.mockResolvedValueOnce({
      data: new Blob([
        JSON.stringify({
          photoPath: 'assigned/tm-1/shelf.png',
          assignedBy: 'tm-1',
          assignedByName: 'Teammate One',
        }),
      ]),
      error: null,
    });

    const forbiddenDelete = await DELETE(
      new Request('http://localhost:3000/api/tasks?id=task-99', {
        method: 'DELETE',
        headers: { Authorization: 'Bearer other-jwt' },
      })
    );
    expect(forbiddenDelete.status).toBe(403);

    // Original assigner (tm-1) CAN delete it
    storageListMock.mockResolvedValueOnce({
      data: [{ name: 'task-99.json' }],
      error: null,
    });
    storageDownloadMock.mockResolvedValueOnce({
      data: new Blob([
        JSON.stringify({
          photoPath: 'assigned/tm-1/shelf.png',
          assignedBy: 'tm-1',
          assignedByName: 'Teammate One',
        }),
      ]),
      error: null,
    });
    tasksDeleteEqMock.mockResolvedValueOnce({ error: null });

    const creatorDelete = await DELETE(
      new Request('http://localhost:3000/api/tasks?id=task-99', {
        method: 'DELETE',
        headers: { Authorization: 'Bearer valid-tm-jwt' },
      })
    );
    expect(creatorDelete.status).toBe(200);
  });

  it('POST /api/tasks requires giver confirmation for summarized task batches and rejects CSV from teammates', async () => {
    getUserMock.mockResolvedValue({
      data: { user: { id: 'tm-1', email: 'tm1@example.com' } },
      error: null,
    });
    profileSingleMock.mockResolvedValue({
      data: { id: 'tm-1', name: 'Teammate One', role: 'teammate', email: 'tm1@example.com' },
      error: null,
    });

    const { POST } = await import('@/app/api/tasks/route');

    // CSV import rejected for teammates
    const csvRes = await POST(
      new Request('http://localhost:3000/api/tasks', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer valid-tm-jwt',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          source: 'csv',
          tasks: [{ date: '2026-12-07', title: 'Task A', assigned_to: null }],
        }),
      })
    );
    expect(csvRes.status).toBe(403);

    // Unconfirmed batch rejected until validated by giver
    const unconfirmedRes = await POST(
      new Request('http://localhost:3000/api/tasks', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer valid-tm-jwt',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          source: 'summarizer',
          tasks: [{ date: '2026-12-07', title: 'Task A', assigned_to: null }],
        }),
      })
    );
    expect(unconfirmedRes.status).toBe(400);

    // Validated & confirmed batch succeeds cleanly
    taskSelectSingleMock.mockResolvedValueOnce({ data: { id: 'admin-1' }, error: null });
    tasksInsertSelectMock.mockResolvedValueOnce({
      data: [
        { id: 't-1', date: '2026-12-07', title: 'Inspect inventory', assigned_to: 'admin-1' },
        { id: 't-2', date: '2026-12-07', title: 'Update shift log', assigned_to: null },
      ],
      error: null,
    });

    const confirmedRes = await POST(
      new Request('http://localhost:3000/api/tasks', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer valid-tm-jwt',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          source: 'summarizer',
          confirmedByGiver: true,
          tasks: [
            { date: '2026-12-07', title: 'Inspect inventory', assigned_to: 'admin-1' },
            { date: '2026-12-07', title: 'Update shift log', assigned_to: null },
          ],
        }),
      })
    );
    const confirmedBody = await confirmedRes.json();

    expect(confirmedRes.status).toBe(201);
    expect(confirmedBody.count).toBe(2);
    expect(confirmedBody.tasks[0].assigned_by).toBe('tm-1');
    expect(confirmedBody.tasks[1].assigned_to).toBeNull();
  });

  it('POST /api/tasks stores multiple safe photoPaths and returns signed photo_urls', async () => {
    getUserMock.mockResolvedValue({
      data: { user: { id: 'tm-1', email: 'tm1@example.com' } },
      error: null,
    });
    profileSingleMock.mockResolvedValue({
      data: { id: 'tm-1', name: 'Teammate One', role: 'teammate', email: 'tm1@example.com' },
      error: null,
    });
    taskSelectSingleMock.mockResolvedValue({
      data: { id: 'admin-1' },
      error: null,
    });
    tasksInsertSelectMock.mockResolvedValue({
      data: [
        {
          id: 'task-multi-1',
          date: '2026-12-07',
          title: 'Multi-photo inspection',
          assigned_to: 'admin-1',
        },
      ],
      error: null,
    });
    storageCreateSignedUrlsMock.mockResolvedValueOnce({
      data: [
        { path: 'assigned/tm-1/front.png', signedUrl: 'https://signed.example/front.png', error: null },
        { path: 'assigned/tm-1/back.jpg', signedUrl: 'https://signed.example/back.jpg', error: null },
      ],
      error: null,
    });

    const { POST } = await import('@/app/api/tasks/route');

    // Reject if any path in photoPaths fails safe proof path check
    const unsafeRes = await POST(
      new Request('http://localhost:3000/api/tasks', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer valid-tm-jwt',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          title: 'Multi-photo inspection',
          date: '2026-12-07',
          assignedTo: 'admin-1',
          photoPaths: ['assigned/tm-1/front.png', '../bad-traversal.png'],
        }),
      })
    );
    expect(unsafeRes.status).toBe(400);

    const res = await POST(
      new Request('http://localhost:3000/api/tasks', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer valid-tm-jwt',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          title: 'Multi-photo inspection',
          date: '2026-12-07',
          assignedTo: 'admin-1',
          photoPaths: ['assigned/tm-1/front.png', 'assigned/tm-1/back.jpg'],
        }),
      })
    );
    const body = await res.json();

    expect(res.status).toBe(201);
    expect(body.tasks).toHaveLength(1);
    expect(body.tasks[0].photo_path).toBe('assigned/tm-1/front.png');
    expect(body.tasks[0].photo_paths).toEqual([
      'assigned/tm-1/front.png',
      'assigned/tm-1/back.jpg',
    ]);
    expect(body.tasks[0].photo_url).toBe('https://signed.example/front.png');
    expect(body.tasks[0].photo_urls).toEqual([
      'https://signed.example/front.png',
      'https://signed.example/back.jpg',
    ]);
  });

  it('fetchSignedPhotoUrls caches signed URLs on client and clears cleanly on logout', async () => {
    const { clearClientCache } = await import('@/lib/client-cache');
    const { fetchSignedPhotoUrls } = await import('@/lib/photos');
    clearClientCache();

    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          urls: { 'assigned/u1/doc.pdf': 'https://signed.example/doc.pdf?t=1' },
        }),
        { status: 200 }
      )
    );
    vi.stubGlobal('fetch', fetchMock);

    const first = await fetchSignedPhotoUrls(['assigned/u1/doc.pdf'], 'jwt-1');
    const second = await fetchSignedPhotoUrls(['assigned/u1/doc.pdf'], 'jwt-1');

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(first['assigned/u1/doc.pdf']).toBe('https://signed.example/doc.pdf?t=1');
    expect(second['assigned/u1/doc.pdf']).toBe('https://signed.example/doc.pdf?t=1');

    clearClientCache();
    vi.unstubAllGlobals();
  });

  it('verifyAuthenticatedUser never trusts unverified JWT sub if verified user.id differs', async () => {
    const spoofedPayload = Buffer.from(
      JSON.stringify({ sub: '11111111-1111-4111-8111-111111111111', exp: 9999999999 }),
      'utf8'
    ).toString('base64url');
    const tokenWithMismatchedSub = `hdr.${spoofedPayload}.sig`;

    getUserMock.mockResolvedValueOnce({
      data: { user: { id: 'real-tm-1', email: 'real@example.com' } },
      error: null,
    });
    profileSingleMock
      .mockResolvedValueOnce({
        data: { id: '11111111-1111-4111-8111-111111111111', name: 'Admin Spoof', role: 'admin' },
        error: null,
      })
      .mockResolvedValueOnce({
        data: { id: 'real-tm-1', name: 'Real Teammate', role: 'teammate', email: 'real@example.com' },
        error: null,
      });

    const { verifyAuthenticatedUser } = await import('@/lib/supabase-admin');
    const res = await verifyAuthenticatedUser(
      new Request('http://localhost:3000/api/users', {
        headers: { Authorization: `Bearer ${tokenWithMismatchedSub}` },
      })
    );

    expect(res.errorResponse).toBeNull();
    expect(res.user?.id).toBe('real-tm-1');
    expect(res.profile?.role).toBe('teammate');
  });
});

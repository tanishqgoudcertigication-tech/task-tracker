import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  invalidateTaskMetadataCache,
  readTaskMetadataMap,
} from '@/lib/task-meta-server';

describe('task-meta-server batch cache regression', () => {
  const originalVitest = process.env.VITEST;

  afterEach(() => {
    if (originalVitest === undefined) delete process.env.VITEST;
    else process.env.VITEST = originalVitest;
    invalidateTaskMetadataCache();
  });

  it('returns batch assignedBy metadata on cached second lookup (fixes creator DELETE 403)', async () => {
    // Enable production cache path to verify the exact fast-path bug
    delete process.env.VITEST;
    invalidateTaskMetadataCache();

    const batchPayload = {
      taskIds: ['task-1', 'task-2'],
      assignedBy: 'user-varun',
      assignedByName: 'VARUN',
      photoPath: null,
      photoPaths: null,
    };

    const listMock = vi.fn().mockResolvedValue({
      data: [{ name: 'batch-1.json' }],
      error: null,
    });
    const downloadMock = vi.fn().mockResolvedValue({
      data: {
        text: async () => JSON.stringify(batchPayload),
      },
      error: null,
    });

    const supabaseMock = {
      storage: {
        from: () => ({
          list: listMock,
          download: downloadMock,
        }),
      },
    } as never;

    // 1. First read (GET /api/tasks): populates singleMetaByTaskId=null AND batchMetaByTaskId
    const first = await readTaskMetadataMap(supabaseMock, ['task-1', 'task-2']);
    expect(first['task-1']?.assignedBy).toBe('user-varun');
    expect(first['task-2']?.assignedBy).toBe('user-varun');

    // 2. Second read (DELETE /api/tasks?id=task-1 within 60s TTL): MUST hit batchMetaByTaskId
    const second = await readTaskMetadataMap(supabaseMock, ['task-1']);
    expect(second['task-1']?.assignedBy).toBe('user-varun');
    expect(second['task-1']?.assignedByName).toBe('VARUN');
    // Cached: no second storage list or download needed
    expect(listMock).toHaveBeenCalledTimes(1);
    expect(downloadMock).toHaveBeenCalledTimes(1);
  });

  it('paginates storage list beyond 1000 entries', async () => {
    delete process.env.VITEST;
    invalidateTaskMetadataCache();

    const page1 = Array.from({ length: 1000 }, (_, i) => ({
      name: `${String(i).padStart(4, '0')}.json`,
    }));
    const page2 = [{ name: 'batch-late.json' }];

    const listMock = vi
      .fn()
      .mockResolvedValueOnce({ data: page1, error: null })
      .mockResolvedValueOnce({ data: page2, error: null });

    const downloadMock = vi.fn().mockResolvedValue({
      data: {
        text: async () =>
          JSON.stringify({
            taskIds: ['late-task'],
            assignedBy: 'user-late',
            assignedByName: 'LATE',
          }),
      },
      error: null,
    });

    const supabaseMock = {
      storage: {
        from: () => ({
          list: listMock,
          download: downloadMock,
        }),
      },
    } as never;

    const result = await readTaskMetadataMap(supabaseMock, ['late-task']);
    expect(listMock).toHaveBeenCalledTimes(2);
    expect(result['late-task']?.assignedBy).toBe('user-late');
  });
});

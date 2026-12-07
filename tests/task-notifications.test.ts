import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildAssignedTaskNotifications,
  loadSeenTaskIds,
  saveSeenTaskIds,
  showBrowserTaskNotification,
} from '@/lib/task-notifications';
import type { Task } from '@/lib/supabase';

function makeLocalStorageMock() {
  const store = new Map<string, string>();
  return {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, value);
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
    clear: () => {
      store.clear();
    },
  };
}

describe('task-notifications helpers', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('prioritizes today & direct tasks, excludes past/other-user tasks, and computes href/seen flags', () => {
    const tasks: Task[] = [
      { id: 'past-1', date: '2026-12-06', title: 'Old task', assigned_to: 'u1' },
      { id: 'other-1', date: '2026-12-07', title: 'For Bob only', assigned_to: 'u2' },
      {
        id: 'future-direct',
        date: '2026-12-09',
        title: 'Prepare release notes',
        assigned_to: 'u1',
        assigned_by_name: 'Alice',
      },
      {
        id: 'today-all',
        date: '2026-12-07',
        title: 'Standup update',
        assigned_to: null,
      },
      {
        id: 'today-direct',
        date: '2026-12-07',
        title: 'Fix login redirect',
        assigned_to: 'u1',
        assigned_by_name: 'Maya',
      },
    ];

    const seen = new Set(['today-all']);
    const result = buildAssignedTaskNotifications(tasks, 'u1', '2026-12-07', seen, 10);

    expect(result.map((r) => r.taskId)).toEqual([
      'today-direct',
      'today-all',
      'future-direct',
    ]);

    expect(result[0]).toMatchObject({
      id: 'assigned-today-direct',
      title: 'Fix login redirect',
      subtitle: 'Assigned by Maya · Due today',
      href: '/today',
      isUnseen: true,
      isDirect: true,
    });

    expect(result[1]).toMatchObject({
      subtitle: 'Assigned to Everyone · Due today',
      href: '/today',
      isUnseen: false,
      isDirect: false,
    });

    expect(result[2]).toMatchObject({
      subtitle: 'Assigned by Alice',
      href: '/progress',
      isUnseen: true,
      isDirect: true,
    });
  });

  it('respects notification limit and handles missing inputs gracefully', () => {
    const tasks: Task[] = [
      { id: '1', date: '2026-12-07', title: 'Task 1', assigned_to: 'u1' },
      { id: '2', date: '2026-12-07', title: 'Task 2', assigned_to: 'u1' },
      { id: '3', date: '2026-12-08', title: 'Task 3', assigned_to: 'u1' },
    ];

    expect(buildAssignedTaskNotifications([], 'u1', '2026-12-07', new Set())).toEqual([]);
    expect(buildAssignedTaskNotifications(tasks, '', '2026-12-07', new Set())).toEqual([]);
    expect(
      buildAssignedTaskNotifications(tasks, 'u1', '2026-12-07', new Set(), 2)
    ).toHaveLength(2);
  });

  it('loads and saves seen task IDs bounded to 250 items in localStorage', () => {
    const storage = makeLocalStorageMock();
    vi.stubGlobal('window', { localStorage: storage });

    expect(loadSeenTaskIds('u1')).toEqual({ initialized: false, ids: new Set() });

    const manyIds = new Set<string>();
    for (let i = 1; i <= 265; i++) {
      manyIds.add(`task-${i}`);
    }
    saveSeenTaskIds('u1', manyIds);

    const loaded = loadSeenTaskIds('u1');
    expect(loaded.initialized).toBe(true);
    expect(loaded.ids.size).toBe(250);
    expect(loaded.ids.has('task-1')).toBe(false);
    expect(loaded.ids.has('task-16')).toBe(true);
    expect(loaded.ids.has('task-265')).toBe(true);
  });

  it('triggers native Notification only when permission is granted and wires click navigation', () => {
    expect(showBrowserTaskNotification('Test', 'Body', 'tag-1')).toBe(false);

    const focusSpy = vi.fn();
    const closeSpy = vi.fn();
    const navSpy = vi.fn();
    const calls: Array<{ title: string; options?: NotificationOptions }> = [];

    class MockNotification {
      static permission: NotificationPermission = 'default';
      onclick: (() => void) | null = null;
      constructor(title: string, options?: NotificationOptions) {
        calls.push({ title, options });
      }
      close() {
        closeSpy();
      }
    }

    vi.stubGlobal('window', {
      Notification: MockNotification,
      focus: focusSpy,
    });
    vi.stubGlobal('Notification', MockNotification);

    // Permission is 'default' -> suppressed cleanly
    expect(showBrowserTaskNotification('Task A', 'Assigned by Alice', 'tt-a', navSpy)).toBe(false);
    expect(calls).toHaveLength(0);

    // Permission is 'granted' -> shown and clickable
    const createdInstances: MockNotification[] = [];
    class GrantedNotification extends MockNotification {
      static override permission: NotificationPermission = 'granted';
      constructor(title: string, options?: NotificationOptions) {
        super(title, options);
        createdInstances.push(this);
      }
    }
    vi.stubGlobal('Notification', GrantedNotification);
    vi.stubGlobal('window', {
      Notification: GrantedNotification,
      focus: focusSpy,
    });

    expect(showBrowserTaskNotification('Task B', 'Due today', 'tt-b', navSpy)).toBe(true);
    expect(calls).toEqual([
      {
        title: 'Task B',
        options: {
          body: 'Due today',
          icon: '/icon',
          tag: 'tt-b',
        },
      },
    ]);

    createdInstances[0]?.onclick?.();
    expect(focusSpy).toHaveBeenCalledTimes(1);
    expect(navSpy).toHaveBeenCalledTimes(1);
    expect(closeSpy).toHaveBeenCalledTimes(1);
  });
});

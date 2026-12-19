import type { Task } from './supabase';

const OFFLINE_TASKS_PREFIX = 'tt_offline_today_tasks_';
const OFFLINE_SNAPSHOT_MAX_AGE_MS = 24 * 60 * 60_000;

interface OfflineTaskSnapshot {
  date: string;
  savedAt: number;
  tasks: Array<Pick<Task, 'id' | 'date' | 'title' | 'assigned_to' | 'assigned_by_name'>>;
}

/**
 * Persists a minimal, non-sensitive snapshot of today's tasks for offline read-only viewing.
 */
export function saveOfflineTodaySnapshot(
  userId: string,
  date: string,
  tasks: Task[]
): void {
  if (typeof window === 'undefined' || !userId || !date) return;
  try {
    const payload: OfflineTaskSnapshot = {
      date,
      savedAt: Date.now(),
      tasks: tasks.slice(0, 100).map((t) => ({
        id: String(t.id),
        date: t.date,
        title: t.title,
        assigned_to: t.assigned_to ?? null,
        assigned_by_name: t.assigned_by_name ?? null,
      })),
    };
    window.localStorage.setItem(
      `${OFFLINE_TASKS_PREFIX}${userId}`,
      JSON.stringify(payload)
    );
  } catch {
    // Ignore storage quota errors
  }
}

/**
 * Loads the offline snapshot for today's tasks if fresh (within 24 hours).
 */
export function loadOfflineTodaySnapshot(
  userId: string,
  date: string
): { tasks: Task[]; savedAt: number } | null {
  if (typeof window === 'undefined' || !userId || !date) return null;
  try {
    const raw = window.localStorage.getItem(`${OFFLINE_TASKS_PREFIX}${userId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<OfflineTaskSnapshot>;
    if (
      parsed.date !== date ||
      typeof parsed.savedAt !== 'number' ||
      !Array.isArray(parsed.tasks)
    ) {
      return null;
    }
    if (Date.now() - parsed.savedAt > OFFLINE_SNAPSHOT_MAX_AGE_MS) {
      return null;
    }
    return {
      tasks: parsed.tasks as Task[],
      savedAt: parsed.savedAt,
    };
  } catch {
    return null;
  }
}

/**
 * Removes all user-scoped offline task snapshots on sign-out.
 */
export function clearOfflineTodaySnapshots(): void {
  if (typeof window === 'undefined') return;
  try {
    const toDelete: string[] = [];
    for (let i = 0; i < window.localStorage.length; i++) {
      const key = window.localStorage.key(i);
      if (key && key.startsWith(OFFLINE_TASKS_PREFIX)) {
        toDelete.push(key);
      }
    }
    for (const key of toDelete) {
      window.localStorage.removeItem(key);
    }
  } catch {
    // Ignore storage access errors
  }
}

import type { Task } from './supabase';
import { formatISTDisplayDate } from './date';
import { isTauriDesktop, sendNativeDesktopNotification } from './desktop';

export interface AssignedTaskNotification {
  id: string;
  taskId: string;
  title: string;
  subtitle: string;
  date: string;
  dateStr: string;
  href: string;
  isUnseen: boolean;
  isDirect: boolean;
}

const SEEN_STORAGE_PREFIX = 'tt_seen_assigned_tasks_';

/**
 * Loads the set of assigned task IDs already acknowledged by the user.
 */
export function loadSeenTaskIds(userId: string): {
  initialized: boolean;
  ids: Set<string>;
} {
  if (typeof window === 'undefined' || !userId) {
    return { initialized: false, ids: new Set() };
  }
  try {
    const raw = window.localStorage.getItem(`${SEEN_STORAGE_PREFIX}${userId}`);
    if (raw === null) {
      return { initialized: false, ids: new Set() };
    }
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return {
        initialized: true,
        ids: new Set(parsed.map((v) => String(v))),
      };
    }
  } catch {
    // Ignore storage read errors
  }
  return { initialized: false, ids: new Set() };
}

/**
 * Persists acknowledged task IDs cleanly (bounded to the most recent 250 IDs).
 */
export function saveSeenTaskIds(userId: string, ids: Set<string>): void {
  if (typeof window === 'undefined' || !userId) return;
  try {
    const bounded = Array.from(ids).slice(-250);
    window.localStorage.setItem(`${SEEN_STORAGE_PREFIX}${userId}`, JSON.stringify(bounded));
  } catch {
    // Ignore quota or storage write errors
  }
}

/**
 * Builds prioritized assigned-task notifications for a user from active/upcoming tasks.
 */
export function buildAssignedTaskNotifications(
  tasks: Task[],
  userId: string,
  todayDate: string,
  seenTaskIds: Set<string>,
  limit: number = 12
): AssignedTaskNotification[] {
  if (!userId || !Array.isArray(tasks) || tasks.length === 0) return [];

  const relevant = tasks
    .filter((t) => (!t.assigned_to || t.assigned_to === userId) && t.date >= todayDate)
    .sort((a, b) => {
      // Today first, then earliest upcoming date, direct assignments prioritized
      if (a.date !== b.date) return a.date.localeCompare(b.date);
      const aDirect = a.assigned_to === userId ? 0 : 1;
      const bDirect = b.assigned_to === userId ? 0 : 1;
      return aDirect - bDirect;
    })
    .slice(0, limit);

  return relevant.map((task) => {
    const tid = String(task.id);
    const isDirect = task.assigned_to === userId;
    const isToday = task.date === todayDate;
    const byLine = task.assigned_by_name
      ? `Assigned by ${task.assigned_by_name}`
      : isDirect
      ? 'Assigned to you'
      : 'Assigned to Everyone';

    return {
      id: `assigned-${tid}`,
      taskId: tid,
      title: task.title,
      subtitle: `${byLine}${isToday ? ' · Due today' : ''}`,
      date: task.date,
      dateStr: formatISTDisplayDate(task.date),
      href: isToday ? '/today' : '/progress',
      isUnseen: !seenTaskIds.has(tid),
      isDirect,
    };
  });
}

/**
 * Displays a native Web Notification when browser permission is granted.
 */
export function showBrowserTaskNotification(
  title: string,
  body: string,
  tag: string,
  onClickNavigate?: () => void
): boolean {
  if (isTauriDesktop()) {
    void sendNativeDesktopNotification(title, body);
    return true;
  }

  if (typeof window === 'undefined' || !('Notification' in window)) {
    return false;
  }
  if (Notification.permission !== 'granted') {
    return false;
  }

  try {
    const note = new Notification(title, {
      body,
      icon: '/icon',
      tag,
    });
    note.onclick = () => {
      try {
        window.focus();
      } catch {
        // Ignore window focus restrictions
      }
      onClickNavigate?.();
      note.close();
    };
    return true;
  } catch {
    return false;
  }
}

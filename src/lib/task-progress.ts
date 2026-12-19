import type { Profile, Submission, Task, TaskStatusItem } from './supabase';

export type TaskProgressState =
  | 'completed_approved'
  | 'completed_pending'
  | 'completed_rejected'
  | 'not_done'
  | 'awaiting'
  | 'missed';

export interface TaskAssigneeProgress {
  userId: string;
  userName: string;
  role: string;
  state: TaskProgressState;
  done: boolean | null;
  reason?: string | null;
  submissionStatus?: string | null;
  completionPhotoPath?: string | null;
  completionPhotoUrl?: string | null;
}

export interface TaskWithProgress extends Task {
  progress_state: TaskProgressState;
  progress_label: string;
  done_count: number;
  target_count: number;
  completion_percent: number;
  completion_photo_path?: string | null;
  completion_photo_url?: string | null;
  reason?: string | null;
  breakdown?: TaskAssigneeProgress[];
}

export interface TaskProgressSummary {
  total: number;
  completed: number;
  inProgress: number;
  notDone: number;
  missed: number;
  averagePercent: number;
}

interface ComputeTaskProgressInput {
  task: Task;
  todayDate: string;
  membersById: Record<string, Profile>;
  teammates: Profile[];
  submissionsMap: Record<string, Submission>;
  signedUrls: Record<string, string>;
}

function resolveSingleUserState(
  taskId: string | number,
  taskDate: string,
  todayDate: string,
  sub: Submission | undefined,
  signedUrls: Record<string, string>
): {
  state: TaskProgressState;
  done: boolean | null;
  reason: string | null;
  photoPath: string | null;
  photoUrl: string | null;
} {
  if (!sub) {
    return {
      state: taskDate < todayDate ? 'missed' : 'awaiting',
      done: null,
      reason: null,
      photoPath: null,
      photoUrl: null,
    };
  }

  const item: TaskStatusItem | undefined = Array.isArray(sub.task_status)
    ? sub.task_status.find((entry) => String(entry.task_id) === String(taskId))
    : undefined;

  // Legacy submission without per-task breakdown
  if (!item) {
    const legacyPath = sub.photo_path || null;
    const legacyUrl = legacyPath ? signedUrls[legacyPath] ?? null : null;
    if (sub.status === 'approved') {
      return { state: 'completed_approved', done: true, reason: null, photoPath: legacyPath, photoUrl: legacyUrl };
    }
    if (sub.status === 'rejected') {
      return { state: 'completed_rejected', done: true, reason: null, photoPath: legacyPath, photoUrl: legacyUrl };
    }
    return { state: 'completed_pending', done: true, reason: null, photoPath: legacyPath, photoUrl: legacyUrl };
  }

  const photoPath = item.photo_path || item.photo_paths?.[0] || null;
  const photoUrl = photoPath ? signedUrls[photoPath] ?? null : null;

  if (!item.done) {
    return {
      state: 'not_done',
      done: false,
      reason: item.reason || null,
      photoPath,
      photoUrl,
    };
  }

  if (sub.status === 'approved') {
    return { state: 'completed_approved', done: true, reason: null, photoPath, photoUrl };
  }
  if (sub.status === 'rejected') {
    return { state: 'completed_rejected', done: true, reason: null, photoPath, photoUrl };
  }
  return { state: 'completed_pending', done: true, reason: null, photoPath, photoUrl };
}

function labelForState(state: TaskProgressState): string {
  switch (state) {
    case 'completed_approved':
      return 'Done · Approved';
    case 'completed_pending':
      return 'Done · Pending Review';
    case 'completed_rejected':
      return 'Done · Resubmit Needed';
    case 'not_done':
      return 'Not Done';
    case 'missed':
      return 'Missed';
    default:
      return 'In Progress';
  }
}

/**
 * Computes per-task completion progress for both targeted and team-wide ("Everyone") tasks.
 */
export function computeTaskProgress({
  task,
  todayDate,
  membersById,
  teammates,
  submissionsMap,
  signedUrls,
}: ComputeTaskProgressInput): TaskWithProgress {
  if (task.assigned_to) {
    const assignee = membersById[task.assigned_to];
    const sub = submissionsMap[`${task.assigned_to}_${task.date}`];
    const single = resolveSingleUserState(task.id, task.date, todayDate, sub, signedUrls);
    const isDone = single.done === true;

    return {
      ...task,
      progress_state: single.state,
      progress_label: labelForState(single.state),
      done_count: isDone ? 1 : 0,
      target_count: 1,
      completion_percent: isDone ? 100 : 0,
      completion_photo_path: single.photoPath,
      completion_photo_url: single.photoUrl,
      reason: single.reason,
      breakdown: [
        {
          userId: task.assigned_to,
          userName: assignee?.name || assignee?.email || 'Assignee',
          role: assignee?.role || 'teammate',
          state: single.state,
          done: single.done,
          reason: single.reason,
          submissionStatus: sub?.status ?? null,
          completionPhotoPath: single.photoPath,
          completionPhotoUrl: single.photoUrl,
        },
      ],
    };
  }

  // Team-wide ("Everyone") task: track progress across all teammates
  const targetMembers = teammates.length > 0 ? teammates : Object.values(membersById);
  const breakdown: TaskAssigneeProgress[] = targetMembers.map((member) => {
    const sub = submissionsMap[`${member.id}_${task.date}`];
    const res = resolveSingleUserState(task.id, task.date, todayDate, sub, signedUrls);
    return {
      userId: member.id,
      userName: member.name || member.email || 'Teammate',
      role: member.role,
      state: res.state,
      done: res.done,
      reason: res.reason,
      submissionStatus: sub?.status ?? null,
      completionPhotoPath: res.photoPath,
      completionPhotoUrl: res.photoUrl,
    };
  });

  const targetCount = breakdown.length;
  const doneItems = breakdown.filter((b) => b.done === true);
  const doneCount = doneItems.length;
  const notDoneCount = breakdown.filter((b) => b.state === 'not_done').length;
  const approvedCount = doneItems.filter((b) => b.state === 'completed_approved').length;
  const completionPercent = targetCount > 0 ? Math.round((doneCount / targetCount) * 100) : 0;

  let aggregateState: TaskProgressState = 'awaiting';
  if (targetCount > 0 && approvedCount === targetCount) {
    aggregateState = 'completed_approved';
  } else if (doneCount > 0) {
    aggregateState = 'completed_pending';
  } else if (targetCount > 0 && notDoneCount === targetCount) {
    aggregateState = 'not_done';
  } else if (task.date < todayDate) {
    aggregateState = 'missed';
  }

  const firstPhoto = doneItems.find((b) => b.completionPhotoUrl || b.completionPhotoPath);

  return {
    ...task,
    progress_state: aggregateState,
    progress_label: targetCount > 0 ? `${doneCount}/${targetCount} Done` : 'No teammates',
    done_count: doneCount,
    target_count: targetCount,
    completion_percent: completionPercent,
    completion_photo_path: firstPhoto?.completionPhotoPath ?? null,
    completion_photo_url: firstPhoto?.completionPhotoUrl ?? null,
    reason: null,
    breakdown,
  };
}

/**
 * Summarizes overall progress statistics across a list of tasks with computed progress.
 */
export function summarizeTaskProgress(tasks: TaskWithProgress[]): TaskProgressSummary {
  const total = tasks.length;
  if (total === 0) {
    return { total: 0, completed: 0, inProgress: 0, notDone: 0, missed: 0, averagePercent: 0 };
  }

  let completed = 0;
  let inProgress = 0;
  let notDone = 0;
  let missed = 0;
  let percentSum = 0;

  for (const t of tasks) {
    percentSum += t.completion_percent;
    if (
      t.progress_state === 'completed_approved' ||
      t.progress_state === 'completed_pending' ||
      t.progress_state === 'completed_rejected'
    ) {
      completed++;
    } else if (t.progress_state === 'not_done') {
      notDone++;
    } else if (t.progress_state === 'missed') {
      missed++;
    } else {
      inProgress++;
    }
  }

  return {
    total,
    completed,
    inProgress,
    notDone,
    missed,
    averagePercent: Math.round(percentSum / total),
  };
}

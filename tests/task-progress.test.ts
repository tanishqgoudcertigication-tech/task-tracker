import { describe, expect, it } from 'vitest';
import { computeTaskProgress, summarizeTaskProgress } from '@/lib/task-progress';
import type { Profile, Submission, Task } from '@/lib/supabase';

const MEMBERS: Profile[] = [
  { id: 'u1', name: 'Asha', role: 'teammate', email: 'asha@example.com' },
  { id: 'u2', name: 'Vikram', role: 'teammate', email: 'vikram@example.com' },
  { id: 'adm1', name: 'Lead', role: 'admin', email: 'lead@example.com' },
];

const MEMBERS_BY_ID: Record<string, Profile> = Object.fromEntries(
  MEMBERS.map((m) => [m.id, m])
);
const TEAMMATES = MEMBERS.filter((m) => m.role === 'teammate');

describe('task progress computation & summary', () => {
  it('computes single-assignee approved, incomplete, awaiting, and missed states', () => {
    const subsMap: Record<string, Submission> = {
      'u1_2026-12-06': {
        id: 's1',
        user_id: 'u1',
        date: '2026-12-06',
        status: 'approved',
        task_status: [
          { task_id: '10', title: 'Done task', done: true, photo_path: 'completed/u1/proof.png' },
          { task_id: '11', title: 'Blocked task', done: false, reason: 'Stock arrived late' },
        ],
      },
    };

    const doneTask: Task = { id: '10', date: '2026-12-06', title: 'Done task', assigned_to: 'u1' };
    const notDoneTask: Task = { id: '11', date: '2026-12-06', title: 'Blocked task', assigned_to: 'u1' };
    const awaitingTask: Task = { id: '12', date: '2026-12-06', title: 'Future/today', assigned_to: 'u2' };
    const missedTask: Task = { id: '13', date: '2026-12-05', title: 'Yesterday', assigned_to: 'u2' };

    const signedUrls = { 'completed/u1/proof.png': 'https://signed.example/proof.png' };

    const resDone = computeTaskProgress({
      task: doneTask,
      todayDate: '2026-12-06',
      membersById: MEMBERS_BY_ID,
      teammates: TEAMMATES,
      submissionsMap: subsMap,
      signedUrls,
    });
    expect(resDone.progress_state).toBe('completed_approved');
    expect(resDone.completion_percent).toBe(100);
    expect(resDone.completion_photo_url).toBe('https://signed.example/proof.png');

    const resBlocked = computeTaskProgress({
      task: notDoneTask,
      todayDate: '2026-12-06',
      membersById: MEMBERS_BY_ID,
      teammates: TEAMMATES,
      submissionsMap: subsMap,
      signedUrls,
    });
    expect(resBlocked.progress_state).toBe('not_done');
    expect(resBlocked.reason).toBe('Stock arrived late');
    expect(resBlocked.completion_percent).toBe(0);

    const resAwaiting = computeTaskProgress({
      task: awaitingTask,
      todayDate: '2026-12-06',
      membersById: MEMBERS_BY_ID,
      teammates: TEAMMATES,
      submissionsMap: subsMap,
      signedUrls,
    });
    expect(resAwaiting.progress_state).toBe('awaiting');

    const resMissed = computeTaskProgress({
      task: missedTask,
      todayDate: '2026-12-06',
      membersById: MEMBERS_BY_ID,
      teammates: TEAMMATES,
      submissionsMap: subsMap,
      signedUrls,
    });
    expect(resMissed.progress_state).toBe('missed');
  });

  it('computes team-wide progress and breakdown for tasks assigned to Everyone', () => {
    const subsMap: Record<string, Submission> = {
      'u1_2026-12-06': {
        id: 's1',
        user_id: 'u1',
        date: '2026-12-06',
        status: 'pending',
        task_status: [{ task_id: '20', title: 'Sanitize counters', done: true }],
      },
    };

    const sharedTask: Task = {
      id: '20',
      date: '2026-12-06',
      title: 'Sanitize counters',
      assigned_to: null,
    };

    const res = computeTaskProgress({
      task: sharedTask,
      todayDate: '2026-12-06',
      membersById: MEMBERS_BY_ID,
      teammates: TEAMMATES,
      submissionsMap: subsMap,
      signedUrls: {},
    });

    expect(res.done_count).toBe(1);
    expect(res.target_count).toBe(2);
    expect(res.completion_percent).toBe(50);
    expect(res.progress_label).toBe('1/2 Done');
    expect(res.breakdown).toHaveLength(2);

    const summary = summarizeTaskProgress([res]);
    expect(summary).toEqual({
      total: 1,
      completed: 1,
      inProgress: 0,
      notDone: 0,
      missed: 0,
      averagePercent: 50,
    });
  });
});

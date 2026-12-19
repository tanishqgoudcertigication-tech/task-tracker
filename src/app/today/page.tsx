'use client';

import React, { useState, useEffect, useMemo } from 'react';
import Link from 'next/link';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  PieChart,
  Pie,
  Cell,
} from 'recharts';
import { AuthGuard } from '@/components/auth-guard';
import { DashboardShell } from '@/components/ui/dashboard-shell';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Toast } from '@/components/ui/toast';
import { Skeleton } from '@/components/ui/skeleton';
import { EmptyState } from '@/components/ui/empty-state';
import { ProgressBar } from '@/components/ui/progress-bar';
import { PhotoPicker, type SelectedPhotoAttachment } from '@/components/ui/photo-picker';
import { PhotoLightbox } from '@/components/ui/photo-lightbox';
import { AttachmentThumb } from '@/components/ui/attachment-thumb';
import { useAuth } from '@/context/auth-context';
import { supabase, Task, Submission, TaskStatusItem } from '@/lib/supabase';
import { fetchSignedPhotoUrls, uploadMultipleTaskPhotos } from '@/lib/photos';
import {
  coalesceRequest,
  getCachedValue,
  isCacheFresh,
  setCachedValue,
  invalidateCachePrefixes,
} from '@/lib/client-cache';
import { getAccessTokenCoalesced } from '@/lib/api-client';
import { getTodayIST, formatISTDisplayDate } from '@/lib/date';
import {
  loadOfflineTodaySnapshot,
  saveOfflineTodaySnapshot,
} from '@/lib/offline-cache';

function buildSubmissionSnapshot(subs: Submission[], date: string) {
  const todaySub = subs.find((s) => s.date === date) || null;
  const choices: Record<string, 'done' | 'not_done'> = {};
  const reasons: Record<string, string> = {};
  const photoPaths: Record<string, string[]> = {};
  const pathsToSign: string[] = [];

  if (todaySub?.task_status && Array.isArray(todaySub.task_status)) {
    todaySub.task_status.forEach((item: TaskStatusItem) => {
      choices[item.task_id] = item.done ? 'done' : 'not_done';
      if (item.reason) {
        reasons[item.task_id] = item.reason;
      }
      const itemPaths = Array.from(
        new Set([
          ...(Array.isArray(item.photo_paths) ? item.photo_paths.filter(Boolean) : []),
          ...(item.photo_path ? [item.photo_path] : []),
        ])
      );
      if (itemPaths.length > 0) {
        photoPaths[item.task_id] = itemPaths;
        pathsToSign.push(...itemPaths);
      }
    });
  }

  return { todaySub, choices, reasons, photoPaths, pathsToSign };
}

function TodayContent() {
  const { user, profile } = useAuth();

  const [todayDate] = useState(() => getTodayIST());
  const [initialTodayCache] = useState(() => {
    if (!user?.id) return null;
    const today = getTodayIST();
    return getCachedValue<{ tasks: Task[]; submissions: Submission[] }>(
      `${user.id}:today:${today}`
    );
  });
  const [initialSubSnap] = useState(() =>
    initialTodayCache
      ? buildSubmissionSnapshot(initialTodayCache.submissions, getTodayIST())
      : null
  );

  const [tasks, setTasks] = useState<Task[]>(() => initialTodayCache?.tasks ?? []);
  const [tasksLoading, setTasksLoading] = useState(() => !initialTodayCache);
  const [tasksError, setTasksError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');

  // Interactive task choices ('done' | 'not_done') & reasons for not_done
  const [taskChoices, setTaskChoices] = useState<Record<string, 'done' | 'not_done'>>(
    () => initialSubSnap?.choices ?? {}
  );
  const [taskReasons, setTaskReasons] = useState<Record<string, string>>(
    () => initialSubSnap?.reasons ?? {}
  );
  const [touchedReasons, setTouchedReasons] = useState<Record<string, boolean>>({});

  // Completion photos per task (supports multi-file & folder uploads)
  const [completedPhotoItems, setCompletedPhotoItems] = useState<
    Record<string, SelectedPhotoAttachment[]>
  >({});
  const [existingCompletedPhotoPaths, setExistingCompletedPhotoPaths] = useState<
    Record<string, string[]>
  >(() => initialSubSnap?.photoPaths ?? {});
  const [signedCompletedUrls, setSignedCompletedUrls] = useState<Record<string, string>>({});
  const [lightboxPhoto, setLightboxPhoto] = useState<{
    title: string;
    subtitle?: string | null;
    url: string | null;
    urls?: string[] | null;
  } | null>(null);

  // Submission state
  const [submission, setSubmission] = useState<Submission | null>(
    () => initialSubSnap?.todaySub ?? null
  );
  const [allUserSubmissions, setAllUserSubmissions] = useState<Submission[]>(
    () => initialTodayCache?.submissions ?? []
  );
  const [submissionLoading, setSubmissionLoading] = useState(() => !initialTodayCache);
  const [submissionError, setSubmissionError] = useState<string | null>(null);

  // Submitting state
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitSuccess, setSubmitSuccess] = useState<string | null>(null);

  // Refresh key
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    let ignore = false;
    const currentUserId = user?.id;
    if (!currentUserId) return;

    const applySubmissionsSnapshot = (subs: Submission[]) => {
      setAllUserSubmissions(subs);
      const snap = buildSubmissionSnapshot(subs, todayDate);
      setSubmission(snap.todaySub);
      setSubmissionError(null);

      if (snap.todaySub?.task_status && Array.isArray(snap.todaySub.task_status)) {
        setTaskChoices(snap.choices);
        setTaskReasons(snap.reasons);
        setExistingCompletedPhotoPaths(snap.photoPaths);
      }

      return snap.pathsToSign;
    };

    const cacheKey = `${currentUserId}:today:${todayDate}`;

    async function loadData() {
      const token = await getAccessTokenCoalesced();

      if (refreshKey === 0 && isCacheFresh(cacheKey, 15_000)) {
        const fresh = getCachedValue<{ tasks: Task[]; submissions: Submission[] }>(cacheKey);
        if (fresh) {
          setTasks(fresh.tasks);
          setTasksError(null);
          setTasksLoading(false);
          const pathsToSign = applySubmissionsSnapshot(fresh.submissions);
          setSubmissionLoading(false);
          if (pathsToSign.length > 0 && token) {
            fetchSignedPhotoUrls(pathsToSign, token).then((urls) => {
              if (!ignore) setSignedCompletedUrls(urls);
            });
          }
          return;
        }
      }

      const [tasksOutcome, subsOutcome] = await coalesceRequest(cacheKey, async () => {
        const tasksPromise: Promise<{ tasks: Task[]; error: string | null }> = (async () => {
          try {
            if (token) {
              const res = await fetch(`/api/tasks?date=${encodeURIComponent(todayDate)}`, {
                headers: { Authorization: `Bearer ${token}` },
              });
              const body = await res.json().catch(() => ({}));
              if (!res.ok) throw new Error(body.error || 'Failed to load tasks.');
              const relevant = ((body.tasks || []) as Task[]).filter(
                (t) => !t.assigned_to || t.assigned_to === currentUserId
              );
              return { tasks: relevant, error: null };
            }
            const { data, error } = await supabase
              .from('tasks')
              .select('*')
              .eq('date', todayDate)
              .or(`assigned_to.is.null,assigned_to.eq.${currentUserId}`)
              .order('id', { ascending: true });
            if (error) throw error;
            return { tasks: data || [], error: null };
          } catch (err: unknown) {
            return {
              tasks: [],
              error: err instanceof Error ? err.message : 'Failed to load tasks.',
            };
          }
        })();

        const subsPromise: Promise<{ submissions: Submission[]; error: string | null }> = (async () => {
          try {
            const { data, error } = await supabase
              .from('submissions')
              .select('*')
              .eq('user_id', currentUserId)
              .order('date', { ascending: false });
            if (error) throw error;
            return { submissions: data || [], error: null };
          } catch (err: unknown) {
            return {
              submissions: [],
              error: err instanceof Error ? err.message : 'Failed to load submission.',
            };
          }
        })();

        const outcomes = await Promise.all([tasksPromise, subsPromise]);
        if (!outcomes[0].error && !outcomes[1].error) {
          setCachedValue(cacheKey, {
            tasks: outcomes[0].tasks,
            submissions: outcomes[1].submissions,
          });
        }
        return outcomes;
      });
      if (ignore) return;

      if (tasksOutcome.error) {
        const offline = loadOfflineTodaySnapshot(currentUserId!, todayDate);
        if (offline && offline.tasks.length > 0) {
          setTasks(offline.tasks);
          setTasksError(
            `Offline snapshot (read-only) — ${tasksOutcome.error}`
          );
        } else {
          setTasksError(tasksOutcome.error);
        }
      } else {
        setTasks(tasksOutcome.tasks);
        setTasksError(null);
        saveOfflineTodaySnapshot(currentUserId!, todayDate, tasksOutcome.tasks);
      }
      setTasksLoading(false);

      if (subsOutcome.error) {
        setSubmissionError(subsOutcome.error);
      } else {
        const pathsToSign = applySubmissionsSnapshot(subsOutcome.submissions);
        if (!tasksOutcome.error) {
          setCachedValue(cacheKey, {
            tasks: tasksOutcome.tasks,
            submissions: subsOutcome.submissions,
          });
        }
        if (pathsToSign.length > 0 && token) {
          fetchSignedPhotoUrls(pathsToSign, token).then((urls) => {
            if (!ignore) setSignedCompletedUrls(urls);
          });
        } else if (pathsToSign.length === 0) {
          setSignedCompletedUrls({});
        }
      }
      setSubmissionLoading(false);
    }

    loadData();

    return () => {
      ignore = true;
    };
  }, [user, todayDate, refreshKey]);

  // Handle task choice selection ('done' or 'not_done')
  const handleSelectChoice = (taskId: string, choice: 'done' | 'not_done') => {
    setTaskChoices((prev) => ({
      ...prev,
      [taskId]: choice,
    }));
    setSubmitError(null);
    setSubmitSuccess(null);
  };

  // Handle reason text change
  const handleReasonChange = (taskId: string, val: string) => {
    setTaskReasons((prev) => ({
      ...prev,
      [taskId]: val,
    }));
    setTouchedReasons((prev) => ({
      ...prev,
      [taskId]: true,
    }));
  };

  // Submission handler
  const handleSubmitDay = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || tasks.length === 0) return;

    // Validate that every task is chosen and all 'not_done' tasks have valid reasons
    const missingChoice = tasks.find((t) => !taskChoices[t.id]);
    if (missingChoice) {
      setSubmitError('Please mark every task as either Done or Not done.');
      return;
    }

    const invalidReason = tasks.find((t) => {
      if (taskChoices[t.id] === 'not_done') {
        const r = (taskReasons[t.id] || '').trim();
        return r.length < 5 || r.length > 300;
      }
      return false;
    });

    if (invalidReason) {
      setSubmitError(
        'Please provide a valid reason (between 5 and 300 characters) for all incomplete tasks.'
      );
      return;
    }

    setSubmitting(true);
    setSubmitError(null);
    setSubmitSuccess(null);

    try {
      const token = (await supabase.auth.getSession()).data.session?.access_token;

      // Upload any newly attached per-task completion photos (single, multi-file, or folder)
      const uploadedPaths: Record<string, string[]> = {};
      for (const task of tasks) {
        if (taskChoices[task.id] !== 'done') continue;
        const pendingFiles = (completedPhotoItems[task.id] || [])
          .map((item) => item.file)
          .filter((f): f is File => Boolean(f));
        if (pendingFiles.length > 0) {
          if (!token) {
            throw new Error('Session expired. Please sign in again to upload photos.');
          }
          const result = await uploadMultipleTaskPhotos(
            pendingFiles,
            'completed',
            token,
            task.id
          );
          uploadedPaths[task.id] = result.paths;
        }
      }

      const taskStatusPayload: TaskStatusItem[] = tasks.map((t) => {
        const isDone = taskChoices[t.id] === 'done';
        const mergedPaths = isDone
          ? [
              ...(existingCompletedPhotoPaths[t.id] || []),
              ...(uploadedPaths[t.id] || []),
            ]
          : [];
        const uniquePaths = Array.from(new Set(mergedPaths));
        const primaryPath = uniquePaths[0];
        return {
          task_id: t.id,
          title: t.title,
          done: isDone,
          reason: !isDone ? (taskReasons[t.id] || '').trim() : undefined,
          ...(primaryPath ? { photo_path: primaryPath } : {}),
          ...(uniquePaths.length > 0 ? { photo_paths: uniquePaths } : {}),
        };
      });

      const primaryPhotoPath =
        taskStatusPayload.find((item) => item.done && item.photo_path)?.photo_path || null;

      if (submission && submission.status === 'rejected') {
        // Update existing rejected row to 'pending'
        const { error: updateError } = await supabase
          .from('submissions')
          .update({
            status: 'pending',
            task_status: taskStatusPayload,
            photo_path: primaryPhotoPath,
          })
          .eq('id', submission.id);

        if (updateError) throw updateError;
      } else {
        // Insert new pending row
        const { error: insertError } = await supabase
          .from('submissions')
          .insert({
            user_id: user.id,
            date: todayDate,
            status: 'pending',
            task_status: taskStatusPayload,
            photo_path: primaryPhotoPath,
          });

        if (insertError) throw insertError;
      }

      Object.values(completedPhotoItems)
        .flat()
        .forEach((item) => URL.revokeObjectURL(item.previewUrl));
      setCompletedPhotoItems({});
      invalidateCachePrefixes(['today:', 'calendar:', 'admin:', 'reports:', 'notifications:', 'tasks-progress:']);
      setSubmitSuccess('Daily tasks submitted successfully!');
      setRefreshKey((k) => k + 1);
    } catch (err: unknown) {
      console.error('Submission failed:', err);
      const msg = err instanceof Error ? err.message : 'Submission failed. Please try again.';
      setSubmitError(msg);
    } finally {
      setSubmitting(false);
    }
  };

  // Filter tasks by top bar search
  const filteredTasks = useMemo(() => {
    if (!searchQuery.trim()) return tasks;
    return tasks.filter((t) => t.title.toLowerCase().includes(searchQuery.toLowerCase()));
  }, [tasks, searchQuery]);

  // Read-only vs editable mode
  // Allow editing and resubmitting only if there is no submission or if status is 'rejected'
  const isReadOnly = !!submission && submission.status !== 'rejected';
  const isRejected = !!submission && submission.status === 'rejected';

  // Counts & Validation
  const doneCount = tasks.filter((t) => taskChoices[t.id] === 'done').length;
  const progressPercent = tasks.length > 0 ? (doneCount / tasks.length) * 100 : 0;
  const firstName = profile?.name ? profile.name.split(' ')[0] : 'there';
  const uncompletedTasksCount = tasks.length - doneCount;

  // Check form validity for submit button
  const isFormValid = useMemo(() => {
    if (tasks.length === 0) return false;
    for (const t of tasks) {
      const choice = taskChoices[t.id];
      if (!choice) return false;
      if (choice === 'not_done') {
        const r = (taskReasons[t.id] || '').trim();
        if (r.length < 5 || r.length > 300) return false;
      }
    }
    return true;
  }, [tasks, taskChoices, taskReasons]);

  // Derive Streak, 14-day strip, Completion ring, and "This week" bar chart client-side
  const subMap = useMemo(() => {
    const map: Record<string, Submission> = {};
    for (const s of allUserSubmissions) {
      map[s.date] = s;
    }
    return map;
  }, [allUserSubmissions]);

  // Streak: consecutive approved days ending today (or yesterday)
  const currentStreak = useMemo(() => {
    const [y, m, d] = todayDate.split('-').map(Number);
    const todayApproved = subMap[todayDate]?.status === 'approved';
    const startOffset = todayApproved ? 0 : 1;
    let streak = 0;

    for (let i = 0; i < 365; i++) {
      const dt = new Date(Date.UTC(y, m - 1, d - startOffset - i));
      const iso = dt.toISOString().split('T')[0];
      if (subMap[iso]?.status === 'approved') {
        streak++;
      } else {
        break;
      }
    }
    return streak;
  }, [todayDate, subMap]);

  // Mini 14-day strip (last 14 days)
  const mini14Days = useMemo(() => {
    const days: { date: string; status: 'approved' | 'pending' | 'rejected' | 'past_empty' }[] = [];
    const [y, m, d] = todayDate.split('-').map(Number);
    for (let i = 13; i >= 0; i--) {
      const dt = new Date(Date.UTC(y, m - 1, d - i));
      const iso = dt.toISOString().split('T')[0];
      const s = subMap[iso];
      let st: 'approved' | 'pending' | 'rejected' | 'past_empty' = 'past_empty';
      if (s?.status === 'approved') st = 'approved';
      else if (s?.status === 'pending') st = 'pending';
      else if (s?.status === 'rejected') st = 'rejected';
      days.push({ date: iso, status: st });
    }
    return days;
  }, [todayDate, subMap]);

  // Completion % Ring
  const totalApproved = useMemo(() => {
    return allUserSubmissions.filter((s) => s.status === 'approved').length;
  }, [allUserSubmissions]);

  const completionRate = useMemo(() => {
    const total = Math.max(1, allUserSubmissions.length);
    return Math.round((totalApproved / total) * 100);
  }, [totalApproved, allUserSubmissions]);

  const ringData = useMemo(() => {
    return [
      { name: 'Approved', value: completionRate, color: 'var(--tt-green)' },
      { name: 'Remaining', value: 100 - completionRate, color: 'var(--tt-surface)' },
    ];
  }, [completionRate]);

  // "This week" bar chart of approved days (Mon - Sun)
  const thisWeekData = useMemo(() => {
    const today = new Date();
    const dayOfWeek = today.getDay();
    const diffToMonday = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
    const monday = new Date(today);
    monday.setDate(today.getDate() + diffToMonday);

    const weekLabels = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
    return weekLabels.map((label, idx) => {
      const d = new Date(monday);
      d.setDate(monday.getDate() + idx);
      const iso = d.toISOString().split('T')[0];
      const s = subMap[iso];
      return {
        day: label,
        approved: s?.status === 'approved' ? 1 : 0,
        pending: s?.status === 'pending' ? 1 : 0,
      };
    });
  }, [subMap]);

  return (
    <DashboardShell
      searchPlaceholder="Search shift tasks..."
      searchValue={searchQuery}
      onSearchChange={setSearchQuery}
      pendingCount={uncompletedTasksCount}
    >
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left Large Card: Tasks Checklist & Submission (lg:col-span-7) */}
        <div className="lg:col-span-7 space-y-6">
          <Card stagger={1} className="space-y-6">
            {/* Greeting & Date Header */}
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 pb-4 border-b border-[var(--tt-border-subtle)]">
              <div className="space-y-1">
                <span className="text-[10px] sm:text-[11px] tracking-[0.25em] font-semibold text-[var(--tt-text-muted)] uppercase block">
                  {formatISTDisplayDate(todayDate)}
                </span>
                <h1 className="font-serif text-3xl sm:text-4xl font-light text-[var(--tt-text)] tracking-tight">
                  Good morning, {firstName}
                </h1>
                <p className="text-xs text-[var(--tt-text-muted)]">
                  Check off your tasks, attach optional completion photos, and keep your streak unbroken.
                </p>
              </div>

              <Link
                href="/assign"
                className="inline-flex items-center justify-center gap-1.5 min-h-[38px] px-3.5 py-2 rounded-xl border border-[var(--tt-border)] bg-[var(--tt-surface)] hover:border-[var(--tt-accent)] text-xs font-medium text-[var(--tt-text)] transition-colors shrink-0"
              >
                <svg aria-hidden="true" className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.75" d="M12 4.5v15m7.5-7.5h-15" />
                </svg>
                <span>Assign Task</span>
              </Link>
            </div>

            {/* Status Banner when submitted (hide orphaned non-approved submissions when no tasks exist) */}
            {submission && (tasks.length > 0 || submission.status === 'approved') && (
              <div className="space-y-2">
                <div className="flex items-center justify-between pb-2 border-b border-[var(--tt-border-subtle)]">
                  <span className="text-xs font-medium text-[var(--tt-text-muted)]">Today&apos;s Submission</span>
                  <Badge status={submission.status} />
                </div>

                {submission.status === 'approved' && (
                  <Toast
                    type="success"
                    message="Submission approved by admin. Daily streak safely extended!"
                  />
                )}
                {submission.status === 'pending' && (
                  <Toast
                    type="pending"
                    message="Submission sent. Awaiting admin review."
                  />
                )}
                {submission.status === 'rejected' && (
                  <Toast
                    type="error"
                    message="Submission rejected. Please review task statuses, provide complete reasons, and resubmit."
                  />
                )}
              </div>
            )}

            {/* Checklist Header */}
            <div className="flex items-center justify-between">
              <div>
                <span className="text-[10px] tracking-[0.2em] font-semibold text-[var(--tt-text-muted)] uppercase block mb-0.5">
                  CHECKLIST
                </span>
                <h2 className="font-serif text-xl font-light text-[var(--tt-text)]">
                  Today&apos;s Shift Tasks
                </h2>
              </div>
              {tasks.length > 0 && (
                <span className="text-xs text-[var(--tt-text-muted)] font-medium px-3 py-1 rounded-full bg-[var(--tt-surface)] border border-[var(--tt-border-subtle)]">
                  {doneCount} of {tasks.length} done
                </span>
              )}
            </div>

            {tasks.length > 0 && <ProgressBar value={progressPercent} />}

            {tasksLoading || submissionLoading ? (
              <div className="space-y-3 py-2">
                <Skeleton className="h-14 w-full rounded-xl" />
                <Skeleton className="h-14 w-full rounded-xl" />
                <Skeleton className="h-14 w-full rounded-xl" />
              </div>
            ) : tasksError ? (
              <Toast type="error" message={tasksError} />
            ) : submissionError ? (
              <Toast type="error" message={submissionError} />
            ) : filteredTasks.length === 0 ? (
              <EmptyState
                title="No tasks scheduled"
                description={`No shift tasks found for today (${todayDate}). Check back later or ask your manager.`}
              />
            ) : isReadOnly ? (
              /* READ-ONLY SUMMARY (status pending or approved) */
              <div className="space-y-3">
                <ul className="space-y-3">
                  {filteredTasks.map((task) => {
                    const isTaskDone = taskChoices[task.id] === 'done';
                    const reason = taskReasons[task.id] || '';
                    const assignedUrls = task.photo_urls?.length
                      ? task.photo_urls
                      : task.photo_url
                        ? [task.photo_url]
                        : [];
                    const assignedUrl = assignedUrls[0] ?? null;
                    const completedPaths = existingCompletedPhotoPaths[task.id] ?? [];
                    const completedUrls = completedPaths
                      .map((path) => signedCompletedUrls[path])
                      .filter(Boolean);
                    const completedUrl = completedUrls[0] ?? null;

                    return (
                      <li
                        key={task.id}
                        className="p-3.5 rounded-xl bg-[var(--tt-surface)] border border-[var(--tt-border-subtle)] space-y-2.5"
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="flex items-start gap-3">
                            <span
                              className={`w-5 h-5 min-w-5 min-h-5 rounded-full flex items-center justify-center text-xs mt-0.5 ${
                                isTaskDone
                                  ? 'bg-[#34C759]/20 text-[var(--tt-green)] border border-[#34C759]/40'
                                  : 'bg-[#FF3B30]/20 text-[var(--tt-accent)] border border-[#FF3B30]/40'
                              }`}
                            >
                              {isTaskDone ? '✓' : '✕'}
                            </span>
                            <div>
                              <span
                                className={`text-sm block ${
                                  isTaskDone ? 'text-[var(--tt-text)]' : 'text-[var(--tt-text)] font-medium'
                                }`}
                              >
                                {task.title}
                              </span>
                              {task.assigned_by_name && (
                                <span className="text-[11px] text-[var(--tt-text-muted)]">
                                  Assigned by {task.assigned_by_name}
                                </span>
                              )}
                            </div>
                          </div>
                          <span
                            className={`text-[10px] font-semibold px-2 py-0.5 rounded-full shrink-0 ${
                              isTaskDone
                                ? 'bg-[#34C759]/15 text-[var(--tt-green)] border border-[#34C759]/30'
                                : 'bg-[#FF3B30]/15 text-[var(--tt-accent)] border border-[#FF3B30]/30'
                            }`}
                          >
                            {isTaskDone ? 'Done' : 'Not done'}
                          </span>
                        </div>

                        {(assignedUrl || completedUrl) && (
                          <div className="pl-8 flex flex-wrap items-center gap-3">
                            {assignedUrl && (
                              <button
                                type="button"
                                onClick={() =>
                                  setLightboxPhoto({
                                    title: `${task.title} — Reference Photo${assignedUrls.length > 1 ? 's' : ''}`,
                                    subtitle: task.assigned_by_name
                                      ? `Assigned by ${task.assigned_by_name}`
                                      : 'Task assignment reference photo',
                                    url: assignedUrl,
                                    urls: assignedUrls,
                                  })
                                }
                                className="inline-flex items-center gap-2 p-1.5 pr-2.5 rounded-lg border border-[var(--tt-border)] bg-[var(--tt-card)] hover:border-[var(--tt-accent)] transition-colors cursor-pointer"
                              >
                                <AttachmentThumb
                                  src={assignedUrl}
                                  alt={`Assigned file for ${task.title}`}
                                  size={32}
                                  className="w-8 h-8 rounded object-cover"
                                />
                                <span className="text-[11px] font-medium text-[var(--tt-text)]">
                                  {assignedUrls.length > 1
                                    ? `Assigned files (${assignedUrls.length})`
                                    : 'Assigned file'}
                                </span>
                              </button>
                            )}

                            {completedUrl && (
                              <button
                                type="button"
                                onClick={() =>
                                  setLightboxPhoto({
                                    title: `${task.title} — Completion Proof${completedUrls.length > 1 ? 's' : ''}`,
                                    subtitle: 'Submitted task completion proof',
                                    url: completedUrl,
                                    urls: completedUrls,
                                  })
                                }
                                className="inline-flex items-center gap-2 p-1.5 pr-2.5 rounded-lg border border-[#34C759]/40 bg-[var(--tt-card)] hover:border-[#34C759] transition-colors cursor-pointer"
                              >
                                <AttachmentThumb
                                  src={completedUrl}
                                  alt={`Completion proof for ${task.title}`}
                                  size={32}
                                  className="w-8 h-8 rounded object-cover"
                                />
                                <span className="text-[11px] font-medium text-[var(--tt-green)]">
                                  {completedUrls.length > 1
                                    ? `Completion proofs (${completedUrls.length})`
                                    : 'Completion proof'}
                                </span>
                              </button>
                            )}
                          </div>
                        )}

                        {!isTaskDone && reason && (
                          <div className="pl-8 pt-1">
                            <div className="p-2.5 rounded-lg bg-[var(--tt-card)] border-l-2 border-[var(--tt-accent)] text-xs text-[var(--tt-text-muted)] italic">
                              <span className="not-italic font-semibold text-[11px] text-[var(--tt-text)] block mb-0.5">
                                Reason provided:
                              </span>
                              &ldquo;{reason}&rdquo;
                            </div>
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>

                <p className="text-center text-xs text-[var(--tt-text-muted)] pt-3">
                  {submission?.status === 'approved'
                    ? 'All tasks have been verified by your admin.'
                    : 'Submission is locked while under admin review.'}
                </p>
              </div>
            ) : (
              /* EDITABLE FORM (unsubmitted or rejected) */
              <form onSubmit={handleSubmitDay} className="space-y-4">
                <ul className="space-y-3">
                  {filteredTasks.map((task) => {
                    const choice = taskChoices[task.id];
                    const isDone = choice === 'done';
                    const isNotDone = choice === 'not_done';
                    const reason = taskReasons[task.id] || '';
                    const isTouched = !!touchedReasons[task.id];
                    const trimmedReasonLen = reason.trim().length;

                    const hasReasonError =
                      isNotDone &&
                      (trimmedReasonLen < 5 || trimmedReasonLen > 300) &&
                      (isTouched || reason.length > 0);

                    return (
                      <li
                        key={task.id}
                        className="p-3.5 rounded-xl bg-[var(--tt-surface)] border border-[var(--tt-border-subtle)] space-y-3 transition-colors"
                      >
                        {/* Task Title & Choices */}
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                          <div className="space-y-1 min-w-0">
                            <span className="text-sm font-medium text-[var(--tt-text)] leading-snug block">
                              {task.title}
                            </span>
                            <div className="flex flex-wrap items-center gap-2">
                              {task.assigned_by_name && (
                                <span className="text-[11px] text-[var(--tt-text-muted)]">
                                  Assigned by {task.assigned_by_name}
                                </span>
                              )}
                              {task.photo_url && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setLightboxPhoto({
                                      title: `${task.title} — Reference Photos`,
                                      subtitle: task.assigned_by_name
                                        ? `Assigned by ${task.assigned_by_name}`
                                        : 'Task assignment reference photos',
                                      url: task.photo_url ?? null,
                                      urls: task.photo_urls ?? (task.photo_url ? [task.photo_url] : null),
                                    })
                                  }
                                  className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-lg border border-[var(--tt-border)] bg-[var(--tt-card)] hover:border-[var(--tt-accent)] text-[11px] font-medium text-[var(--tt-text)] transition-colors cursor-pointer"
                                >
                                  <AttachmentThumb
                                    src={task.photo_url}
                                    alt={`Reference file for ${task.title}`}
                                    size={20}
                                    className="w-5 h-5 rounded object-cover"
                                  />
                                  <span>
                                    {task.photo_urls && task.photo_urls.length > 1
                                      ? `View ${task.photo_urls.length} files`
                                      : 'View assigned file'}
                                  </span>
                                </button>
                              )}
                            </div>
                          </div>

                          {/* Done & Not done buttons with 44px min touch target */}
                          <div className="flex items-center gap-2 shrink-0">
                            <button
                              type="button"
                              onClick={() => handleSelectChoice(task.id, 'done')}
                              className={`min-h-[44px] px-3.5 py-2 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-all duration-150 cursor-pointer focus:outline-hidden focus:ring-2 focus:ring-[var(--tt-accent)] ${
                                isDone
                                  ? 'bg-[#34C759] text-[#14171B] shadow-[0_0_8px_rgba(52,199,89,0.4)]'
                                  : 'bg-[var(--tt-card)] text-[var(--tt-text-muted)] border border-[var(--tt-border)] hover:border-[#34C759] hover:text-[var(--tt-text)]'
                              }`}
                            >
                              <span className="text-sm">✓</span>
                              <span>Done</span>
                            </button>

                            <button
                              type="button"
                              onClick={() => handleSelectChoice(task.id, 'not_done')}
                              className={`min-h-[44px] px-3.5 py-2 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-all duration-150 cursor-pointer focus:outline-hidden focus:ring-2 focus:ring-[var(--tt-accent)] ${
                                isNotDone
                                  ? 'bg-[var(--tt-accent)] text-white shadow-[0_0_8px_rgba(255,59,48,0.4)]'
                                  : 'bg-[var(--tt-card)] text-[var(--tt-text-muted)] border border-[var(--tt-border)] hover:border-[var(--tt-accent)] hover:text-[var(--tt-text)]'
                              }`}
                            >
                              <span className="text-sm">✕</span>
                              <span>Not done</span>
                            </button>
                          </div>
                        </div>

                        {/* Optional completion photos / folder when marked Done */}
                        {isDone && (
                          <div className="pt-2 border-t border-[var(--tt-border-subtle)]">
                            <PhotoPicker
                              compact
                              multiple
                              label="Completion Photos or Folder (Optional)"
                              attachments={[
                                ...(existingCompletedPhotoPaths[task.id] || [])
                                  .filter((path) => Boolean(signedCompletedUrls[path]))
                                  .map((path, idx) => ({
                                    id: `existing-${path}`,
                                    previewUrl: signedCompletedUrls[path],
                                    name: `Previously attached #${idx + 1}`,
                                  })),
                                ...(completedPhotoItems[task.id] || []),
                              ]}
                              disabled={submitting}
                              onSelectFiles={(incoming) => {
                                setCompletedPhotoItems((prev) => ({
                                  ...prev,
                                  [task.id]: [...(prev[task.id] || []), ...incoming].slice(0, 10),
                                }));
                              }}
                              onRemoveItem={(itemId) => {
                                if (itemId.startsWith('existing-')) {
                                  const pathToRemove = itemId.slice('existing-'.length);
                                  setExistingCompletedPhotoPaths((prev) => ({
                                    ...prev,
                                    [task.id]: (prev[task.id] || []).filter(
                                      (p) => p !== pathToRemove
                                    ),
                                  }));
                                  return;
                                }
                                setCompletedPhotoItems((prev) => {
                                  const list = prev[task.id] || [];
                                  const target = list.find((p) => p.id === itemId);
                                  if (target) URL.revokeObjectURL(target.previewUrl);
                                  return {
                                    ...prev,
                                    [task.id]: list.filter((p) => p.id !== itemId),
                                  };
                                });
                              }}
                              onClearAll={() => {
                                setCompletedPhotoItems((prev) => {
                                  for (const item of prev[task.id] || []) {
                                    URL.revokeObjectURL(item.previewUrl);
                                  }
                                  const next = { ...prev };
                                  delete next[task.id];
                                  return next;
                                });
                                setExistingCompletedPhotoPaths((prev) => {
                                  const next = { ...prev };
                                  delete next[task.id];
                                  return next;
                                });
                              }}
                            />
                          </div>
                        )}

                        {/* Required reason textarea if marked Not done */}
                        {isNotDone && (
                          <div className="pt-2 border-t border-[var(--tt-border-subtle)] space-y-1.5">
                            <div className="flex items-center justify-between">
                              <label
                                htmlFor={`reason-${task.id}`}
                                className="block text-xs font-medium text-[var(--tt-text)]"
                              >
                                Why wasn&apos;t this completed?{' '}
                                <span className="text-[var(--tt-accent)]">*</span>
                              </label>
                              <span
                                className={`text-[11px] ${
                                  trimmedReasonLen < 5
                                    ? 'text-[var(--tt-accent)]'
                                    : trimmedReasonLen > 300
                                    ? 'text-[var(--tt-accent)]'
                                    : 'text-[var(--tt-text-muted)]'
                                }`}
                              >
                                {reason.length} / 300
                              </span>
                            </div>

                            <textarea
                              id={`reason-${task.id}`}
                              rows={2}
                              value={reason}
                              maxLength={300}
                              onChange={(e) => handleReasonChange(task.id, e.target.value)}
                              placeholder="Explain what prevented completion (minimum 5 characters)..."
                              className={`w-full min-h-[72px] p-3 rounded-lg bg-[var(--tt-card)] border text-xs text-[var(--tt-text)] placeholder-[var(--tt-text-muted)]/60 resize-y transition-colors focus:outline-hidden focus:ring-2 focus:ring-[var(--tt-accent)] ${
                                hasReasonError ? 'border-[var(--tt-accent)]' : 'border-[var(--tt-border)]'
                              }`}
                            />

                            {/* Inline error notice */}
                            {hasReasonError && (
                              <p className="text-[11px] text-[var(--tt-accent)] flex items-center gap-1">
                                <span className="w-1.5 h-1.5 rounded-full bg-[var(--tt-accent)]" />
                                {trimmedReasonLen === 0
                                  ? 'A reason is required when a task is not done.'
                                  : trimmedReasonLen < 5
                                  ? `Reason must be at least 5 characters (${
                                      5 - trimmedReasonLen
                                    } more needed).`
                                  : 'Reason cannot exceed 300 characters.'}
                              </p>
                            )}
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>

                {submitError && <Toast type="error" message={submitError} />}
                {submitSuccess && <Toast type="success" message={submitSuccess} />}

                {/* Submit / Resubmit Day button */}
                <div className="pt-3">
                  <Button
                    type="submit"
                    variant="primary"
                    loading={submitting}
                    disabled={!isFormValid || submitting}
                    className="w-full min-h-[44px] text-sm"
                  >
                    {submitting
                      ? 'Submitting...'
                      : isRejected
                      ? 'Resubmit Day'
                      : 'Submit Day'}
                  </Button>
                  {!isFormValid && (
                    <p className="text-center text-[11px] text-[var(--tt-text-muted)] pt-2">
                      Mark every task as Done or Not done and provide reasons (min 5 chars) for any
                      incomplete tasks to enable submission.
                    </p>
                  )}
                </div>
              </form>
            )}
          </Card>
        </div>

        {/* Right Stack: Streak, Completion Ring, This Week Bar Chart (lg:col-span-5) */}
        <div className="lg:col-span-5 space-y-6">
          {/* 1. Streak Card + Mini 14-Day Strip */}
          <Card stagger={2} className="space-y-4">
            <div className="flex items-center justify-between border-b border-[var(--tt-border-subtle)] pb-3">
              <span className="text-[11px] font-medium tracking-wide text-[var(--tt-text-muted)] uppercase">
                Active Streak
              </span>
              <div className="flex items-center gap-1.5 text-xs text-[var(--tt-accent)]">
                <span className="w-2 h-2 rounded-full bg-[var(--tt-accent)] shadow-[0_0_8px_var(--tt-accent)]" />
                <span className="font-semibold">Ongoing</span>
              </div>
            </div>

            <div className="flex items-baseline gap-2">
              <span className="font-serif text-5xl sm:text-6xl font-light text-[var(--tt-text)]">
                {currentStreak}
              </span>
              <span className="text-sm text-[var(--tt-text-muted)]">consecutive days</span>
            </div>

            {/* Mini 14-Day Strip */}
            <div className="space-y-1.5 pt-2">
              <span className="text-[10px] uppercase font-semibold text-[var(--tt-text-muted)] block">
                Last 14 Days
              </span>
              <div className="grid grid-cols-14 gap-1 sm:gap-1.5">
                {mini14Days.map((d) => {
                  let bg = 'bg-[var(--tt-surface)] border border-[var(--tt-border-subtle)]';
                  if (d.status === 'approved') bg = 'bg-[#34C759] shadow-[0_0_4px_#34C759]';
                  else if (d.status === 'pending') bg = 'bg-[#FFB020] shadow-[0_0_4px_#FFB020]';
                  else if (d.status === 'rejected') bg = 'bg-[var(--tt-accent)] shadow-[0_0_4px_var(--tt-accent)]';

                  return (
                    <div
                      key={d.date}
                      title={`${d.date}: ${d.status}`}
                      className={`w-full aspect-square rounded-sm ${bg} transition-transform hover:scale-125`}
                    />
                  );
                })}
              </div>
            </div>
          </Card>

          {/* 2. Completion % Ring */}
          <Card stagger={3} className="space-y-4">
            <div className="flex items-center justify-between border-b border-[var(--tt-border-subtle)] pb-3">
              <span className="text-[11px] font-medium tracking-wide text-[var(--tt-text-muted)] uppercase">
                Completion Rate
              </span>
              <span className="text-xs text-[var(--tt-green)] font-semibold">{totalApproved} approved</span>
            </div>

            <div className="flex items-center justify-between gap-4 py-2">
              <div className="space-y-1">
                <span className="font-serif text-4xl sm:text-5xl font-light text-[var(--tt-text)] block">
                  {completionRate}%
                </span>
                <span className="text-xs text-[var(--tt-text-muted)] block">
                  Overall verified shift completion
                </span>
              </div>

              <div className="w-24 h-24 shrink-0 relative flex items-center justify-center">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={ringData}
                      cx="50%"
                      cy="50%"
                      innerRadius={30}
                      outerRadius={42}
                      startAngle={90}
                      endAngle={-270}
                      paddingAngle={0}
                      dataKey="value"
                      stroke="none"
                    >
                      <Cell fill="var(--tt-green)" />
                      <Cell fill="var(--tt-surface)" />
                    </Pie>
                  </PieChart>
                </ResponsiveContainer>
                <span className="absolute font-semibold text-xs text-[var(--tt-text)]">
                  {completionRate}%
                </span>
              </div>
            </div>
          </Card>

          {/* 3. "This Week" Bar Chart */}
          <Card stagger={3} className="space-y-4">
            <div className="flex items-center justify-between border-b border-[var(--tt-border-subtle)] pb-3">
              <span className="text-[11px] font-medium tracking-wide text-[var(--tt-text-muted)] uppercase">
                This Week (Mon – Sun)
              </span>
              <span className="text-xs text-[var(--tt-text-muted)]">Shift consistency</span>
            </div>

            <div className="h-36 w-full -ml-3">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={thisWeekData} margin={{ top: 10, right: 10, left: 0, bottom: 0 }}>
                  <XAxis
                    dataKey="day"
                    stroke="var(--tt-text-muted)"
                    fontSize={11}
                    tickLine={false}
                    axisLine={{ stroke: 'var(--tt-border-subtle)' }}
                  />
                  <YAxis
                    stroke="var(--tt-text-muted)"
                    fontSize={10}
                    tickLine={false}
                    axisLine={false}
                    width={20}
                    domain={[0, 1]}
                    ticks={[0, 1]}
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: 'var(--tt-card)',
                      borderColor: 'var(--tt-border)',
                      borderRadius: '12px',
                      fontSize: '11px',
                      color: 'var(--tt-text)',
                    }}
                    formatter={(val, name) => [val === 1 ? 'Yes' : 'No', String(name)]}
                  />
                  <Bar dataKey="approved" fill="var(--tt-green)" radius={[4, 4, 0, 0]} maxBarSize={24} />
                  <Bar dataKey="pending" fill="var(--tt-amber)" radius={[4, 4, 0, 0]} maxBarSize={24} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </Card>
        </div>
      </div>
      <PhotoLightbox
        open={Boolean(lightboxPhoto)}
        onClose={() => setLightboxPhoto(null)}
        title={lightboxPhoto?.title || 'Task Photo'}
        subtitle={lightboxPhoto?.subtitle}
        imageUrl={lightboxPhoto?.url ?? null}
        imageUrls={lightboxPhoto?.urls}
      />
    </DashboardShell>
  );
}

export default function TodayPage() {
  return (
    <AuthGuard>
      <TodayContent />
    </AuthGuard>
  );
}

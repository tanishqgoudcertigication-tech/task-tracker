'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { AuthGuard } from '@/components/auth-guard';
import { DashboardShell } from '@/components/ui/dashboard-shell';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Toast } from '@/components/ui/toast';
import { Skeleton } from '@/components/ui/skeleton';
import { EmptyState } from '@/components/ui/empty-state';
import { PhotoLightbox } from '@/components/ui/photo-lightbox';
import { AttachmentThumb } from '@/components/ui/attachment-thumb';
import { TaskProgressPill } from '@/components/ui/task-progress-pill';
import { useAuth } from '@/context/auth-context';
import { type Profile } from '@/lib/supabase';
import {
  coalesceRequest,
  getCachedValue,
  isCacheFresh,
  setCachedValue,
} from '@/lib/client-cache';
import { fetchTeamUsersCached, getAccessTokenCoalesced } from '@/lib/api-client';
import { formatMonthYear, getMonthDays, getTodayIST } from '@/lib/date';
import {
  summarizeTaskProgress,
  type TaskWithProgress,
} from '@/lib/task-progress';

type ScopeFilter = 'all' | 'assigned_by_me' | 'assigned_to_me' | 'everyone';
type StatusFilter = 'all' | 'completed' | 'in_progress' | 'not_done' | 'missed';

function TaskProgressContent() {
  const { user } = useAuth();
  const [todayDate] = useState(() => getTodayIST());

  const [currentYear, setCurrentYear] = useState(() => {
    const [y] = getTodayIST().split('-').map(Number);
    return y;
  });
  const [currentMonth, setCurrentMonth] = useState(() => {
    const [, m] = getTodayIST().split('-').map(Number);
    return m;
  });

  const [scopeFilter, setScopeFilter] = useState<ScopeFilter>('all');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');

  const [initialProgressCache] = useState(() => {
    const [y, m] = getTodayIST().split('-').map(Number);
    const days = getMonthDays(y, m).length;
    const first = `${y}-${String(m).padStart(2, '0')}-01`;
    const last = `${y}-${String(m).padStart(2, '0')}-${String(days).padStart(2, '0')}`;
    return {
      tasks: getCachedValue<TaskWithProgress[]>(`tasks-progress:${first}:${last}`),
      members: getCachedValue<Profile[]>('shared:users'),
    };
  });

  const [tasks, setTasks] = useState<TaskWithProgress[]>(
    () => initialProgressCache.tasks ?? []
  );
  const [members, setMembers] = useState<Profile[]>(
    () => initialProgressCache.members ?? []
  );
  const [loading, setLoading] = useState(() => !initialProgressCache.tasks);
  const [error, setError] = useState<string | null>(null);
  const [lightboxPhoto, setLightboxPhoto] = useState<{
    title: string;
    subtitle?: string | null;
    url: string | null;
    urls?: string[] | null;
  } | null>(null);

  const daysInMonth = useMemo(
    () => getMonthDays(currentYear, currentMonth),
    [currentYear, currentMonth]
  );
  const firstDayOfMonth = `${currentYear}-${String(currentMonth).padStart(2, '0')}-01`;
  const lastDayOfMonth = `${currentYear}-${String(currentMonth).padStart(2, '0')}-${String(
    daysInMonth.length
  ).padStart(2, '0')}`;

  useEffect(() => {
    let ignore = false;
    const tasksKey = `tasks-progress:${firstDayOfMonth}:${lastDayOfMonth}`;

    async function loadProgressData() {
      const cached = getCachedValue<TaskWithProgress[]>(tasksKey);
      if (cached) {
        setTasks(cached);
        setLoading(false);
        if (isCacheFresh(tasksKey, 20_000)) {
          const cachedUsers = await fetchTeamUsersCached();
          if (!ignore && cachedUsers.length > 0) setMembers(cachedUsers);
          return;
        }
      }

      try {
        const token = await getAccessTokenCoalesced();
        if (!token) {
          if (!ignore) setLoading(false);
          return;
        }

        const [loadedTasks, loadedUsers] = await Promise.all([
          coalesceRequest(tasksKey, async () => {
            const tasksRes = await fetch(
              `/api/tasks?startDate=${encodeURIComponent(firstDayOfMonth)}&endDate=${encodeURIComponent(
                lastDayOfMonth
              )}&includeProgress=1`,
              { headers: { Authorization: `Bearer ${token}` } }
            );
            const tasksJson = await tasksRes.json().catch(() => ({}));
            if (!tasksRes.ok) {
              throw new Error(tasksJson.error || 'Failed to load task progress.');
            }
            const parsed = Array.isArray(tasksJson.tasks)
              ? (tasksJson.tasks as TaskWithProgress[])
              : [];
            setCachedValue(tasksKey, parsed);
            return parsed;
          }),
          fetchTeamUsersCached(token),
        ]);

        if (!ignore && loadedUsers.length > 0) {
          setMembers(loadedUsers);
        }

        if (!ignore) {
          setTasks(loadedTasks);
          setError(null);
          setLoading(false);
        }
      } catch (err: unknown) {
        if (!ignore) {
          const msg = err instanceof Error ? err.message : 'Failed to load task progress.';
          setError(msg);
          setLoading(false);
        }
      }
    }

    loadProgressData();
    return () => {
      ignore = true;
    };
  }, [firstDayOfMonth, lastDayOfMonth]);

  const membersById = useMemo(() => {
    const map: Record<string, Profile> = {};
    for (const m of members) map[m.id] = m;
    return map;
  }, [members]);

  const currentUserId = user?.id ?? null;

  const filteredTasks = useMemo(() => {
    let list = tasks;

    if (scopeFilter === 'assigned_by_me' && currentUserId) {
      list = list.filter((t) => t.assigned_by === currentUserId);
    } else if (scopeFilter === 'assigned_to_me' && currentUserId) {
      list = list.filter((t) => !t.assigned_to || t.assigned_to === currentUserId);
    } else if (scopeFilter === 'everyone') {
      list = list.filter((t) => !t.assigned_to);
    }

    if (statusFilter === 'completed') {
      list = list.filter(
        (t) =>
          t.progress_state === 'completed_approved' ||
          t.progress_state === 'completed_pending' ||
          t.progress_state === 'completed_rejected'
      );
    } else if (statusFilter === 'in_progress') {
      list = list.filter((t) => t.progress_state === 'awaiting');
    } else if (statusFilter === 'not_done') {
      list = list.filter((t) => t.progress_state === 'not_done');
    } else if (statusFilter === 'missed') {
      list = list.filter((t) => t.progress_state === 'missed');
    }

    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      list = list.filter((t) => {
        const assigneeName = t.assigned_to
          ? membersById[t.assigned_to]?.name || membersById[t.assigned_to]?.email || ''
          : 'everyone';
        const assignerName = t.assigned_by_name || '';
        return (
          t.title.toLowerCase().includes(q) ||
          t.date.includes(q) ||
          assigneeName.toLowerCase().includes(q) ||
          assignerName.toLowerCase().includes(q) ||
          t.progress_label.toLowerCase().includes(q)
        );
      });
    }

    return list;
  }, [tasks, scopeFilter, statusFilter, searchQuery, currentUserId, membersById]);

  const summary = useMemo(() => summarizeTaskProgress(filteredTasks), [filteredTasks]);

  const handlePrevMonth = () => {
    if (currentMonth === 1) {
      setCurrentYear((y) => y - 1);
      setCurrentMonth(12);
    } else {
      setCurrentMonth((m) => m - 1);
    }
  };

  const handleNextMonth = () => {
    if (currentMonth === 12) {
      setCurrentYear((y) => y + 1);
      setCurrentMonth(1);
    } else {
      setCurrentMonth((m) => m + 1);
    }
  };

  return (
    <DashboardShell
      searchPlaceholder="Search task progress, assignees, status..."
      searchValue={searchQuery}
      onSearchChange={setSearchQuery}
    >
      <div className="space-y-6">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
          <div>
            <span className="text-[10px] sm:text-[11px] tracking-[0.25em] font-semibold text-[var(--tt-text-muted)] uppercase block">
              LIVE COMPLETION TRACKING
            </span>
            <h1 className="font-serif text-3xl sm:text-4xl font-light text-[var(--tt-text)] tracking-tight mt-0.5">
              Task Progress
            </h1>
            <p className="text-xs text-[var(--tt-text-muted)] mt-1">
              Track completion rates, teammate breakdowns, incomplete reasons, and proof photos across every assigned task.
            </p>
          </div>

          <Link
            href="/assign"
            className="inline-flex items-center justify-center gap-1.5 min-h-[38px] px-4 py-2 rounded-xl border border-[var(--tt-border)] bg-[var(--tt-surface)] hover:border-[var(--tt-accent)] text-xs font-medium text-[var(--tt-text)] transition-colors shrink-0"
          >
            <svg aria-hidden="true" className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.75" d="M12 4.5v15m7.5-7.5h-15" />
            </svg>
            <span>Assign Task</span>
          </Link>
        </div>

        {/* Summary KPI Strip */}
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-3 sm:gap-4">
          <Card className="p-4 space-y-1">
            <span className="text-[10px] uppercase tracking-wider font-semibold text-[var(--tt-text-muted)]">
              Total Tasks
            </span>
            <p className="font-serif text-2xl sm:text-3xl font-light text-[var(--tt-text-strong)]">
              {summary.total}
            </p>
          </Card>

          <Card className="p-4 space-y-1">
            <span className="text-[10px] uppercase tracking-wider font-semibold text-[var(--tt-text-muted)]">
              Completed
            </span>
            <p className="font-serif text-2xl sm:text-3xl font-light text-[var(--tt-green)]">
              {summary.completed}
            </p>
          </Card>

          <Card className="p-4 space-y-1">
            <span className="text-[10px] uppercase tracking-wider font-semibold text-[var(--tt-text-muted)]">
              In Progress
            </span>
            <p className="font-serif text-2xl sm:text-3xl font-light text-[var(--tt-amber)]">
              {summary.inProgress}
            </p>
          </Card>

          <Card className="p-4 space-y-1">
            <span className="text-[10px] uppercase tracking-wider font-semibold text-[var(--tt-text-muted)]">
              Not Done / Missed
            </span>
            <p className="font-serif text-2xl sm:text-3xl font-light text-[var(--tt-accent)]">
              {summary.notDone + summary.missed}
            </p>
          </Card>

          <Card className="p-4 col-span-2 lg:col-span-1 space-y-2">
            <div className="flex items-center justify-between">
              <label
                htmlFor="overall-task-progress"
                className="text-[10px] uppercase tracking-wider font-semibold text-[var(--tt-text-muted)]"
              >
                Avg Completion
              </label>
              <span className="text-xs font-mono font-semibold text-[var(--tt-text-strong)]">
                {summary.averagePercent}%
              </span>
            </div>
            <progress
              id="overall-task-progress"
              value={summary.averagePercent}
              max={100}
              className="block w-full h-2 rounded-full overflow-hidden"
              style={{ accentColor: 'var(--tt-green)' }}
            />
          </Card>
        </div>

        {/* Filters & Task Progress List */}
        <Card className="space-y-5">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-[var(--tt-border-subtle)] pb-4">
            {/* Scope Tabs */}
            <div className="flex flex-wrap items-center gap-1.5 p-1 bg-[var(--tt-surface)] rounded-xl border border-[var(--tt-border-subtle)] self-start">
              {[
                { id: 'all', label: 'All Tasks' },
                { id: 'assigned_by_me', label: 'Assigned by Me' },
                { id: 'assigned_to_me', label: 'My Tasks' },
                { id: 'everyone', label: 'Everyone' },
              ].map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setScopeFilter(tab.id as ScopeFilter)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all cursor-pointer ${
                    scopeFilter === tab.id
                      ? 'bg-[var(--tt-accent)] text-white shadow-xs'
                      : 'text-[var(--tt-text-muted)] hover:text-[var(--tt-text-strong)]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {/* Month & Status Filter */}
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex items-center gap-1.5 bg-[var(--tt-surface)] border border-[var(--tt-border)] rounded-xl p-1">
                <button
                  type="button"
                  onClick={handlePrevMonth}
                  aria-label="Previous Month"
                  className="p-1.5 rounded-lg hover:bg-[var(--tt-card)] text-[var(--tt-text-muted)] hover:text-[var(--tt-text-strong)] transition-colors cursor-pointer"
                >
                  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.5" d="M15 19l-7-7 7-7" />
                  </svg>
                </button>
                <span className="text-xs font-medium text-[var(--tt-text-strong)] min-w-[110px] text-center">
                  {formatMonthYear(currentYear, currentMonth - 1)}
                </span>
                <button
                  type="button"
                  onClick={handleNextMonth}
                  aria-label="Next Month"
                  className="p-1.5 rounded-lg hover:bg-[var(--tt-card)] text-[var(--tt-text-muted)] hover:text-[var(--tt-text-strong)] transition-colors cursor-pointer"
                >
                  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.5" d="M9 5l7 7-7 7" />
                  </svg>
                </button>
              </div>

              <select
                aria-label="Filter by completion status"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}
                className="min-h-[38px] rounded-xl border border-[var(--tt-border)] bg-[var(--tt-surface)] px-3 py-1.5 text-xs text-[var(--tt-text)] focus:border-[var(--tt-accent)] focus:ring-1 focus:ring-[var(--tt-accent)] focus:outline-none"
              >
                <option value="all">All Statuses</option>
                <option value="completed">Completed</option>
                <option value="in_progress">In Progress</option>
                <option value="not_done">Not Done</option>
                <option value="missed">Missed</option>
              </select>
            </div>
          </div>

          {error && <Toast type="error" message={error} />}

          {loading ? (
            <div className="space-y-3">
              {[...Array(5)].map((_, i) => (
                <Skeleton key={i} className="h-16 w-full rounded-xl" />
              ))}
            </div>
          ) : filteredTasks.length === 0 ? (
            <EmptyState
              title="No matching tasks"
              description={`No tasks found for your selected filters in ${formatMonthYear(currentYear, currentMonth - 1)}.`}
            />
          ) : (
            <ul className="space-y-3">
              {filteredTasks.map((task) => {
                const assignee = task.assigned_to ? membersById[task.assigned_to] : null;
                const isToday = task.date === todayDate;
                const isTeamWide = !task.assigned_to && (task.breakdown?.length ?? 0) > 0;

                return (
                  <li
                    key={task.id}
                    className="p-4 rounded-xl bg-[var(--tt-surface)] border border-[var(--tt-border-subtle)] space-y-3"
                  >
                    <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-2 text-[11px] text-[var(--tt-text-muted)]">
                          <span className="font-mono flex items-center gap-1.5">
                            {task.date}
                            {isToday && (
                              <span className="w-1.5 h-1.5 rounded-full bg-[var(--tt-accent)] shadow-[0_0_6px_var(--tt-accent)]" />
                            )}
                          </span>
                          <span>&middot;</span>
                          {assignee ? (
                            <Badge
                              status={assignee.role === 'admin' ? 'pending' : 'teammate'}
                              label={`To: ${assignee.name || assignee.email || 'Member'}`}
                            />
                          ) : (
                            <span className="italic">To: Everyone</span>
                          )}
                          {task.assigned_by_name && (
                            <span>&middot; By {task.assigned_by_name}</span>
                          )}
                        </div>

                        <p className="text-sm font-medium text-[var(--tt-text-strong)]">
                          {task.title}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-3 shrink-0">
                        {task.photo_url && (
                          <button
                            type="button"
                            onClick={() =>
                              setLightboxPhoto({
                                title: `${task.title} — Reference File${task.photo_urls && task.photo_urls.length > 1 ? 's' : ''}`,
                                subtitle: task.date,
                                url: task.photo_url ?? null,
                                urls: task.photo_urls ?? (task.photo_url ? [task.photo_url] : null),
                              })
                            }
                            className="inline-flex items-center gap-1.5 p-1 pr-2 rounded-lg border border-[var(--tt-border)] bg-[var(--tt-card)] hover:border-[var(--tt-accent)] cursor-pointer"
                          >
                            <AttachmentThumb
                              src={task.photo_url}
                              alt={`Assigned file for ${task.title}`}
                              size={24}
                              className="w-6 h-6 rounded object-cover"
                            />
                            <span className="text-[11px] text-[var(--tt-text)]">
                              {task.photo_urls && task.photo_urls.length > 1
                                ? `Assigned (${task.photo_urls.length})`
                                : 'Assigned'}
                            </span>
                          </button>
                        )}

                        {task.completion_photo_url && (
                          <button
                            type="button"
                            onClick={() =>
                              setLightboxPhoto({
                                title: `${task.title} — Completion Proof`,
                                subtitle: task.date,
                                url: task.completion_photo_url ?? null,
                              })
                            }
                            className="inline-flex items-center gap-1.5 p-1 pr-2 rounded-lg border border-[#34C759]/40 bg-[var(--tt-card)] hover:border-[#34C759] cursor-pointer"
                          >
                            <AttachmentThumb
                              src={task.completion_photo_url}
                              alt={`Completion proof for ${task.title}`}
                              size={24}
                              className="w-6 h-6 rounded object-cover"
                            />
                            <span className="text-[11px] text-[var(--tt-green)]">Completed</span>
                          </button>
                        )}

                        <TaskProgressPill
                          state={task.progress_state}
                          label={task.progress_label}
                          percent={task.completion_percent}
                          taskTitle={task.title}
                        />
                      </div>
                    </div>

                    {task.reason && (
                      <div className="p-2.5 rounded-lg bg-[var(--tt-card)] border-l-2 border-[var(--tt-accent)] text-xs text-[var(--tt-text-muted)] italic">
                        <span className="not-italic font-semibold text-[10px] text-[var(--tt-text)] block mb-0.5">
                          Reason provided:
                        </span>
                        &ldquo;{task.reason}&rdquo;
                      </div>
                    )}

                    {isTeamWide && task.breakdown && (
                      <details className="pt-2 border-t border-[var(--tt-border-subtle)] text-xs">
                        <summary className="cursor-pointer select-none font-medium text-[var(--tt-text-muted)] hover:text-[var(--tt-text)]">
                          View teammate breakdown ({task.done_count} of {task.target_count} completed)
                        </summary>
                        <ul className="mt-2.5 grid grid-cols-1 sm:grid-cols-2 gap-2">
                          {task.breakdown.map((entry) => (
                            <li
                              key={entry.userId}
                              className="p-2.5 rounded-lg bg-[var(--tt-card)] border border-[var(--tt-border-subtle)] space-y-1"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-medium text-[var(--tt-text)] truncate">
                                  {entry.userName}
                                </span>
                                <span
                                  className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${
                                    entry.done
                                      ? 'bg-[#34C759]/15 text-[var(--tt-green)]'
                                      : entry.state === 'not_done' || entry.state === 'missed'
                                      ? 'bg-[#FF3B30]/15 text-[var(--tt-accent)]'
                                      : 'bg-[var(--tt-surface)] text-[var(--tt-text-muted)]'
                                  }`}
                                >
                                  {entry.done
                                    ? entry.submissionStatus === 'approved'
                                      ? 'Approved'
                                      : 'Done'
                                    : entry.state === 'not_done'
                                    ? 'Not done'
                                    : entry.state === 'missed'
                                    ? 'Missed'
                                    : 'Pending'}
                                </span>
                              </div>
                              {entry.reason && (
                                <p className="text-[11px] text-[var(--tt-text-muted)] italic">
                                  &ldquo;{entry.reason}&rdquo;
                                </p>
                              )}
                              {entry.completionPhotoUrl && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setLightboxPhoto({
                                      title: `${task.title} — ${entry.userName}`,
                                      subtitle: `${task.date} · Completion Proof`,
                                      url: entry.completionPhotoUrl ?? null,
                                    })
                                  }
                                  className="text-[11px] text-[var(--tt-green)] hover:underline cursor-pointer"
                                >
                                  View completion photo
                                </button>
                              )}
                            </li>
                          ))}
                        </ul>
                      </details>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
      </div>

      <PhotoLightbox
        open={Boolean(lightboxPhoto)}
        onClose={() => setLightboxPhoto(null)}
        title={lightboxPhoto?.title || 'Task Attachment'}
        subtitle={lightboxPhoto?.subtitle}
        imageUrl={lightboxPhoto?.url ?? null}
        imageUrls={lightboxPhoto?.urls}
      />
    </DashboardShell>
  );
}

export default function TaskProgressPage() {
  return (
    <AuthGuard>
      <TaskProgressContent />
    </AuthGuard>
  );
}

'use client';

import React, { useState, useEffect, useRef, useCallback } from 'react';
import Link from 'next/link';
import { useRouter, usePathname } from 'next/navigation';
import { useAuth } from '@/context/auth-context';
import { supabase, type Task } from '@/lib/supabase';
import { getTodayIST, formatISTDisplayDate } from '@/lib/date';
import {
  coalesceRequest,
  getCachedValue,
  setCachedValue,
  isCacheFresh,
  invalidateCachePrefixes,
} from '@/lib/client-cache';
import { getAccessTokenCoalesced } from '@/lib/api-client';
import {
  loadSeenTaskIds,
  saveSeenTaskIds,
  buildAssignedTaskNotifications,
  showBrowserTaskNotification,
  type AssignedTaskNotification,
} from '@/lib/task-notifications';
import {
  nextRealtimeInstanceTag,
  safeSubscribeChannel,
} from '@/lib/realtime-helper';

export interface NotificationBellDropdownProps {
  enableLiveMonitor?: boolean;
}

export interface NotificationItem {
  id: string;
  taskId?: string;
  title: string;
  subtitle: string;
  dateStr: string;
  href: string;
  hasRedDot?: boolean;
  type: 'admin_pending' | 'unsubmitted' | 'rejected' | 'approved' | 'assigned_task';
}

type BrowserNotifPermission = NotificationPermission | 'unsupported';

function shiftDateIST(daysDelta: number): string {
  const today = getTodayIST();
  const [y, m, d] = today.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + daysDelta));
  const sy = dt.getUTCFullYear();
  const sm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const sd = String(dt.getUTCDate()).padStart(2, '0');
  return `${sy}-${sm}-${sd}`;
}

function doneCountText(done: number, total: number): string {
  return `${done} of ${total} tasks done`;
}

async function fetchAssignedTasksForUser(
  userId: string,
  startDateIST: string,
  endDateIST: string
): Promise<Task[]> {
  return coalesceRequest(
    `notif-tasks:${userId}:${startDateIST}:${endDateIST}`,
    async () => {
      try {
        const token = await getAccessTokenCoalesced();
        if (token) {
          const res = await fetch(
            `/api/tasks?startDate=${encodeURIComponent(startDateIST)}&endDate=${encodeURIComponent(endDateIST)}`,
            {
              headers: { Authorization: `Bearer ${token}` },
            }
          );
          if (res.ok) {
            const json = await res.json();
            if (Array.isArray(json.tasks)) {
              return json.tasks as Task[];
            }
          }
        }
      } catch {
        // Fall back to direct Supabase query below
      }

      const { data } = await supabase
        .from('tasks')
        .select('id, date, title, assigned_to')
        .gte('date', startDateIST)
        .lte('date', endDateIST)
        .or(`assigned_to.is.null,assigned_to.eq.${userId}`)
        .order('date', { ascending: true })
        .limit(50);

      return (data || []) as Task[];
    }
  );
}

export function NotificationBellDropdown({
  enableLiveMonitor = true,
}: NotificationBellDropdownProps = {}) {
  const router = useRouter();
  const pathname = usePathname();
  const { user, profile } = useAuth();
  const currentUserId = user?.id ?? null;
  const isAdmin = profile?.role === 'admin';

  const [initialCache] = useState(() => {
    if (!currentUserId) return null;
    return getCachedValue<NotificationItem[]>(
      `${currentUserId}:notifications:${isAdmin ? 'admin' : 'tm'}`
    );
  });
  const [isOpen, setIsOpen] = useState(false);
  const [items, setItems] = useState<NotificationItem[]>(() => initialCache ?? []);
  const [loading, setLoading] = useState(() => !initialCache);
  const [error, setError] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const [liveToasts, setLiveToasts] = useState<AssignedTaskNotification[]>([]);
  const [liveAnnouncement, setLiveAnnouncement] = useState('');
  const [toastPaused, setToastPaused] = useState(false);
  const [notifPermission, setNotifPermission] = useState<BrowserNotifPermission>('unsupported');

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      if (!active) return;
      if (typeof window !== 'undefined' && typeof Notification !== 'undefined') {
        setNotifPermission(Notification.permission);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  const containerRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const toastPopoverRef = useRef<HTMLDivElement>(null);
  const knownTaskIdsRef = useRef<Set<string>>(new Set());
  const snapshotReadyRef = useRef(false);
  const snapshotUserIdRef = useRef<string | null>(null);

  const dismissToast = useCallback((taskId: string) => {
    setLiveToasts((prev) => prev.filter((t) => t.taskId !== taskId));
  }, []);

  const markTaskAsSeen = useCallback(
    (taskId: string) => {
      if (!user?.id) return;
      const currentSeen = loadSeenTaskIds(user.id).ids;
      currentSeen.add(taskId);
      saveSeenTaskIds(user.id, currentSeen);
      setItems((prev) => {
        const next = prev.map((item) =>
          item.taskId === taskId ? { ...item, hasRedDot: false } : item
        );
        setCachedValue(`${user.id}:notifications:${isAdmin ? 'admin' : 'tm'}`, next);
        return next;
      });
    },
    [user, isAdmin]
  );

  // Sync manual popover top-layer visibility with active liveToasts
  useEffect(() => {
    const el = toastPopoverRef.current as (HTMLDivElement & {
      showPopover?: () => void;
      hidePopover?: () => void;
    }) | null;
    if (!el) return;

    try {
      if (liveToasts.length > 0) {
        if (typeof el.showPopover === 'function' && !el.matches(':popover-open')) {
          el.showPopover();
        }
      } else if (typeof el.hidePopover === 'function' && el.matches(':popover-open')) {
        el.hidePopover();
      }
    } catch {
      // Ignore environments without top-layer popover or :popover-open selector support
    }
  }, [liveToasts]);

  // Auto-dismiss live toasts after 8s unless user hovers or focuses inside a toast
  useEffect(() => {
    if (liveToasts.length === 0 || toastPaused) return;

    const timer = setTimeout(() => {
      setLiveToasts((prev) => prev.slice(1));
    }, 8000);

    return () => clearTimeout(timer);
  }, [liveToasts, toastPaused]);

  // Listen for task changes triggered locally or via Supabase Realtime
  useEffect(() => {
    if (!currentUserId) return;

    const triggerLiveRefresh = () => {
      invalidateCachePrefixes(['notifications:']);
      setRefreshKey((k) => k + 1);
    };

    window.addEventListener('tasks-updated', triggerLiveRefresh);

    if (!enableLiveMonitor) {
      return () => {
        window.removeEventListener('tasks-updated', triggerLiveRefresh);
      };
    }

    const topicName = `assigned-tasks-${currentUserId}-${nextRealtimeInstanceTag()}`;
    const channel = supabase.channel(topicName);
    safeSubscribeChannel(channel, (ch) => {
      ch.on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'tasks' },
        (payload) => {
          const inserted = payload.new as { assigned_to?: string | null } | null;
          if (
            inserted &&
            (inserted.assigned_to === null ||
              inserted.assigned_to === undefined ||
              inserted.assigned_to === currentUserId)
          ) {
            triggerLiveRefresh();
          }
        }
      );
    });

    return () => {
      window.removeEventListener('tasks-updated', triggerLiveRefresh);
      void supabase.removeChannel(channel);
    };
  }, [currentUserId, enableLiveMonitor]);

  // Refreshes:
  // 1. When the page loads
  // 2. When the panel opens (via refreshKey)
  // 3. When tasks are inserted/updated locally or via Realtime
  // 4. Every 30 seconds
  useEffect(() => {
    if (!currentUserId) return;
    const uid: string = currentUserId;

    let active = true;
    const cacheKey = `${uid}:notifications:${isAdmin ? 'admin' : 'tm'}`;

    if (snapshotUserIdRef.current !== uid) {
      snapshotUserIdRef.current = uid;
      snapshotReadyRef.current = false;
      knownTaskIdsRef.current = new Set();
    }

    async function loadNotifications(forceNetwork: boolean = false) {
      if (!forceNetwork && refreshKey === 0 && isCacheFresh(cacheKey, 20_000)) {
        const freshCached = getCachedValue<NotificationItem[]>(cacheKey);
        if (freshCached) {
          if (active) {
            setItems(freshCached);
            setError(null);
            setLoading(false);
          }
          return;
        }
      }

      try {
        const computedItems = await coalesceRequest(
          `notif-load:${cacheKey}`,
          async (): Promise<NotificationItem[]> => {
            const todayIST = getTodayIST();
            const thirtyDaysAhead = shiftDateIST(30);
            const seenState = loadSeenTaskIds(uid);

            const processAssignedTasks = (assignedTasks: Task[]): NotificationItem[] => {
              const assignedNotes = buildAssignedTaskNotifications(
                assignedTasks,
                uid,
                todayIST,
                seenState.ids,
                12
              );

              if (!snapshotReadyRef.current) {
                assignedNotes.forEach((n) => knownTaskIdsRef.current.add(n.taskId));
                snapshotReadyRef.current = true;
              } else {
                const newlyAssigned = assignedNotes.filter(
                  (n) => !knownTaskIdsRef.current.has(n.taskId)
                );
                assignedNotes.forEach((n) => knownTaskIdsRef.current.add(n.taskId));

                if (enableLiveMonitor && newlyAssigned.length > 0) {
                  setLiveToasts((prev) => {
                    const merged = [...prev];
                    newlyAssigned.forEach((item) => {
                      if (!merged.some((m) => m.taskId === item.taskId)) {
                        merged.push(item);
                      }
                    });
                    return merged.slice(-3);
                  });

                  const headline = newlyAssigned[0];
                  setLiveAnnouncement(
                    newlyAssigned.length === 1
                      ? `New task assigned: ${headline.title}. ${headline.subtitle}, ${headline.dateStr}.`
                      : `${newlyAssigned.length} new tasks assigned, starting with ${headline.title}.`
                  );

                  if (newlyAssigned.length === 1) {
                    showBrowserTaskNotification(
                      `New Task: ${headline.title}`,
                      `${headline.subtitle} (${headline.dateStr})`,
                      `tt-task-${headline.taskId}`,
                      () => router.push(headline.href)
                    );
                  } else {
                    showBrowserTaskNotification(
                      `${newlyAssigned.length} New Tasks Assigned`,
                      `${headline.title} — ${headline.subtitle}`,
                      `tt-tasks-batch-${Date.now()}`,
                      () => router.push(headline.href)
                    );
                  }
                }
              }

              return assignedNotes.map((note) => ({
                id: note.id,
                taskId: note.taskId,
                title: note.title,
                subtitle: note.subtitle,
                dateStr: note.dateStr,
                href: note.href,
                hasRedDot: note.isUnseen,
                type: 'assigned_task',
              }));
            };

            if (isAdmin) {
              const [subsRes, assignedTasks] = await Promise.all([
                supabase
                  .from('submissions')
                  .select('id, user_id, date, status, task_status, profiles:user_id(id, name, email)')
                  .eq('status', 'pending')
                  .order('date', { ascending: false })
                  .limit(20),
                fetchAssignedTasksForUser(uid, todayIST, thirtyDaysAhead),
              ]);

              if (subsRes.error) throw subsRes.error;

              const pendingItems: NotificationItem[] = (subsRes.data || []).map((sub) => {
                const profileData = Array.isArray(sub.profiles) ? sub.profiles[0] : sub.profiles;
                const teammateName = profileData?.name || profileData?.email || 'Teammate';

                const tasks = Array.isArray(sub.task_status) ? sub.task_status : [];
                const totalTasks = tasks.length;
                const doneTasks = tasks.filter((t: { done?: boolean }) => !!t.done).length;
                const hasNotDone = tasks.some((t: { done?: boolean }) => !t.done);

                return {
                  id: String(sub.id),
                  title: teammateName,
                  subtitle: totalTasks > 0 ? doneCountText(doneTasks, totalTasks) : 'Pending review',
                  dateStr: formatISTDisplayDate(sub.date),
                  href: `/admin?review=${sub.id}`,
                  hasRedDot: hasNotDone,
                  type: 'admin_pending',
                };
              });

              const assignedItems = processAssignedTasks(assignedTasks);
              const unseenAssigned = assignedItems.filter((item) => item.hasRedDot);
              const seenAssigned = assignedItems.filter((item) => !item.hasRedDot);
              return [...unseenAssigned, ...pendingItems, ...seenAssigned];
            }

            const sevenDaysAgo = shiftDateIST(-7);
            const threeDaysAgo = shiftDateIST(-3);

            const [assignedTasks, subsRes] = await Promise.all([
              fetchAssignedTasksForUser(uid, todayIST, thirtyDaysAhead),
              supabase
                .from('submissions')
                .select('id, user_id, date, status, task_status')
                .gte('date', sevenDaysAgo)
                .order('date', { ascending: false }),
            ]);

            if (subsRes.error) throw subsRes.error;

            const todaysTasks = assignedTasks.filter(
              (t) =>
                t.date === todayIST &&
                (t.assigned_to === null || t.assigned_to === currentUserId)
            );
            const subsData = subsRes.data || [];

            const urgentItems: NotificationItem[] = [];

            const todaySub = subsData.find((s) => s.date === todayIST);
            if (todaysTasks.length > 0 && !todaySub) {
              urgentItems.push({
                id: 'unsubmitted-today',
                title: "Today's tasks not submitted yet",
                subtitle: `${todaysTasks.length} ${todaysTasks.length === 1 ? 'task' : 'tasks'} scheduled`,
                dateStr: formatISTDisplayDate(todayIST),
                href: '/today',
                hasRedDot: true,
                type: 'unsubmitted',
              });
            }

            subsData
              .filter((s) => s.status === 'rejected')
              .forEach((s) => {
                urgentItems.push({
                  id: `rejected-${s.id}`,
                  title: 'Your day was rejected, please resubmit',
                  subtitle: `Reason required for ${formatISTDisplayDate(s.date)}`,
                  dateStr: formatISTDisplayDate(s.date),
                  href: s.date === todayIST ? '/today' : '/calendar',
                  hasRedDot: true,
                  type: 'rejected',
                });
              });

            const approvedItems: NotificationItem[] = subsData
              .filter((s) => s.status === 'approved' && s.date >= threeDaysAgo)
              .map((s) => ({
                id: `approved-${s.id}`,
                title: 'Approved',
                subtitle: `Shift for ${formatISTDisplayDate(s.date)} was approved`,
                dateStr: formatISTDisplayDate(s.date),
                href: '/calendar',
                hasRedDot: false,
                type: 'approved',
              }));

            const assignedItems = processAssignedTasks(assignedTasks);
            const unseenAssigned = assignedItems.filter((item) => item.hasRedDot);
            const seenAssigned = assignedItems.filter((item) => !item.hasRedDot);
            return [
              ...unseenAssigned,
              ...urgentItems,
              ...seenAssigned,
              ...approvedItems,
            ];
          }
        );

        if (!active) return;
        setCachedValue(cacheKey, computedItems);
        setItems(computedItems);
        setError(null);
      } catch (err: unknown) {
        if (!active) return;
        console.error('Failed to load notifications:', err);
        const msg = err instanceof Error ? err.message : 'Failed to load notifications.';
        setError(msg);
      } finally {
        if (active) {
          setLoading(false);
        }
      }
    }

    void loadNotifications();

    const interval = enableLiveMonitor
      ? setInterval(() => {
          void loadNotifications(true);
        }, 30000)
      : null;

    return () => {
      active = false;
      if (interval) clearInterval(interval);
    };
  }, [currentUserId, isAdmin, refreshKey, router, enableLiveMonitor]);

  // When panel opens: refresh data
  const handleToggle = () => {
    if (!isOpen) {
      setRefreshKey((k) => k + 1);
    }
    setIsOpen((prev) => !prev);
  };

  // Close on outside click
  useEffect(() => {
    if (!isOpen) return;

    const handlePointerDown = (e: MouseEvent | TouchEvent) => {
      const target = e.target as Node;
      if (
        panelRef.current &&
        !panelRef.current.contains(target) &&
        !triggerRef.current?.contains(target)
      ) {
        setIsOpen(false);
      }
    };

    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('touchstart', handlePointerDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('touchstart', handlePointerDown);
    };
  }, [isOpen]);

  // Close on Escape & trap focus inside panel
  useEffect(() => {
    if (!isOpen) return;

    const previouslyFocused = document.activeElement as HTMLElement | null;

    // Focus the panel or its first focusable element
    const timer = setTimeout(() => {
      if (panelRef.current) {
        const focusables = panelRef.current.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], input:not([disabled]), [tabindex]:not([tabindex="-1"])'
        );
        if (focusables.length > 0) {
          focusables[0].focus();
        } else {
          panelRef.current.focus();
        }
      }
    }, 40);

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setIsOpen(false);
        triggerRef.current?.focus();
        return;
      }

      if (e.key === 'Tab' && panelRef.current) {
        const focusables = Array.from(
          panelRef.current.querySelectorAll<HTMLElement>(
            'button:not([disabled]), [href], input:not([disabled]), [tabindex]:not([tabindex="-1"])'
          )
        );

        if (focusables.length === 0) {
          e.preventDefault();
          return;
        }

        const first = focusables[0];
        const last = focusables[focusables.length - 1];

        if (e.shiftKey) {
          if (document.activeElement === first) {
            e.preventDefault();
            last.focus();
          }
        } else {
          if (document.activeElement === last) {
            e.preventDefault();
            first.focus();
          }
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);

    return () => {
      clearTimeout(timer);
      window.removeEventListener('keydown', handleKeyDown);
      previouslyFocused?.focus?.();
    };
  }, [isOpen]);

  const handleRowClick = (item: NotificationItem) => {
    setIsOpen(false);
    if (item.taskId) {
      markTaskAsSeen(item.taskId);
    }

    if (item.type === 'admin_pending') {
      if (pathname === '/admin') {
        // Already on admin page: dispatch custom event to open modal immediately
        window.dispatchEvent(
          new CustomEvent('open-admin-review', { detail: { submissionId: item.id } })
        );
      } else {
        router.push(item.href);
      }
    } else {
      router.push(item.href);
    }
  };

  const handleMarkAllRead = () => {
    if (!user?.id) return;
    const seen = loadSeenTaskIds(user.id).ids;
    items.forEach((item) => {
      if (item.taskId) {
        seen.add(item.taskId);
      }
    });
    saveSeenTaskIds(user.id, seen);
    setItems((prev) => {
      const next = prev.map((item) =>
        item.type === 'assigned_task' ? { ...item, hasRedDot: false } : item
      );
      setCachedValue(`${user.id}:notifications:${isAdmin ? 'admin' : 'tm'}`, next);
      return next;
    });
    setLiveToasts([]);
  };

  const handleEnableBrowserAlerts = async () => {
    if (typeof window === 'undefined' || typeof Notification === 'undefined') {
      setNotifPermission('unsupported');
      return;
    }
    try {
      const result = await Notification.requestPermission();
      setNotifPermission(result);
      if (result === 'granted') {
        showBrowserTaskNotification(
          'Task Tracker alerts enabled',
          'You will get a live browser notification whenever a new task is assigned.',
          'tt-alerts-enabled'
        );
      }
    } catch {
      setNotifPermission(Notification.permission);
    }
  };

  const unreadAssignedCount = items.filter(
    (item) => item.type === 'assigned_task' && item.hasRedDot
  ).length;
  const badgeCount = items.filter((item) =>
    item.type === 'assigned_task' ? Boolean(item.hasRedDot) : true
  ).length;
  const displayBadge = badgeCount > 9 ? '9+' : String(badgeCount);

  return (
    <div ref={containerRef} className="relative">
      {/* Bell Trigger Button */}
      <button
        ref={triggerRef}
        type="button"
        onClick={handleToggle}
        aria-label={`Notifications${badgeCount > 0 ? `, ${badgeCount} unread` : ''}`}
        aria-expanded={isOpen}
        aria-haspopup="dialog"
        className="relative w-8 h-8 rounded-full bg-[var(--tt-surface)] border border-[var(--tt-border)] flex items-center justify-center text-[var(--tt-text-muted)] hover:text-[var(--tt-text)] hover:border-[var(--tt-border-hover)] transition-colors cursor-pointer focus:outline-hidden focus:ring-2 focus:ring-[var(--tt-accent)]"
      >
        <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth="1.75"
            d="M14.857 17.082a23.848 23.848 0 005.454-1.31A8.967 8.967 0 0118 9.75v-.7V9A6 6 0 006 9v.75a8.967 8.967 0 01-2.312 6.022c1.733.64 3.56 1.085 5.455 1.31m5.714 0a24.255 24.255 0 01-5.714 0m5.714 0a3 3 0 11-5.714 0"
          />
        </svg>

        {/* Real red badge capped at 9+, hidden when 0 */}
        {badgeCount > 0 && (
          <span className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-[var(--tt-accent)] text-white text-[9px] font-bold flex items-center justify-center shadow-[0_0_8px_var(--tt-accent)] pointer-events-none">
            {displayBadge}
          </span>
        )}
      </button>

      {/* Dropdown Panel: 340px wide on desktop, full width below top bar on mobile */}
      {isOpen && (
        <div
          ref={panelRef}
          role="dialog"
          aria-label="Notifications"
          aria-modal="true"
          tabIndex={-1}
          className="fixed inset-x-3 top-20 sm:top-full sm:mt-2.5 sm:inset-x-auto sm:right-0 sm:w-[340px] bg-[var(--tt-card)] border border-[var(--tt-border)] border-t-2 border-t-[var(--tt-accent)] rounded-2xl shadow-[var(--tt-shadow-modal)] p-3.5 sm:p-4 z-50 animate-in fade-in zoom-in-95 duration-150 focus:outline-hidden"
        >
          {/* Header */}
          <div className="flex items-center justify-between pb-2.5 mb-2.5 border-b border-[var(--tt-border-subtle)] gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <h3 className="font-serif text-lg font-light text-[var(--tt-text)]">Notifications</h3>
              {badgeCount > 0 && (
                <span className="px-2 py-0.5 rounded-full bg-[#FF3B30]/15 text-[var(--tt-accent)] border border-[#FF3B30]/30 text-[10px] font-bold">
                  {displayBadge}
                </span>
              )}
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {unreadAssignedCount > 0 && (
                <button
                  type="button"
                  onClick={handleMarkAllRead}
                  className="text-[11px] font-medium text-[var(--tt-text-muted)] hover:text-[var(--tt-text)] px-2 py-1 rounded-md hover:bg-[var(--tt-surface)] transition-colors cursor-pointer"
                >
                  Mark read
                </button>
              )}
              <button
                type="button"
                onClick={() => setIsOpen(false)}
                className="w-6 h-6 rounded-md text-[var(--tt-text-muted)] hover:text-[var(--tt-text)] hover:bg-[var(--tt-surface)] flex items-center justify-center transition-colors cursor-pointer"
                aria-label="Close notifications"
              >
                <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>
          </div>

          {/* Live Desktop Notification Opt-In Bar */}
          {notifPermission !== 'unsupported' && (
            <div className="mb-2.5 px-2.5 py-2 rounded-xl bg-[var(--tt-surface)]/70 border border-[var(--tt-border-subtle)] flex items-center justify-between gap-2">
              <span className="text-[11px] text-[var(--tt-text-muted)] truncate">
                {notifPermission === 'granted'
                  ? 'Live browser alerts active'
                  : notifPermission === 'denied'
                    ? 'Browser alerts blocked in settings'
                    : 'Get desktop popups for new tasks'}
              </span>
              {notifPermission === 'default' && (
                <button
                  type="button"
                  onClick={() => void handleEnableBrowserAlerts()}
                  className="shrink-0 px-2.5 py-1 rounded-lg bg-[var(--tt-accent)]/15 hover:bg-[var(--tt-accent)]/25 text-[var(--tt-accent)] border border-[var(--tt-accent)]/30 text-[11px] font-semibold transition-colors cursor-pointer"
                >
                  Enable alerts
                </button>
              )}
              {notifPermission === 'granted' && (
                <span className="shrink-0 text-[10px] font-semibold text-[var(--tt-green)]">
                  On
                </span>
              )}
            </div>
          )}

          {/* Body Content */}
          <div className="space-y-2">
            {loading ? (
              /* Skeleton state while loading */
              <div className="space-y-2.5 py-1">
                <div className="h-12 w-full rounded-xl bg-[var(--tt-surface)] animate-pulse" />
                <div className="h-12 w-full rounded-xl bg-[var(--tt-surface)] animate-pulse" />
                <div className="h-12 w-full rounded-xl bg-[var(--tt-surface)] animate-pulse" />
              </div>
            ) : error ? (
              /* Error state with Retry button */
              <div className="py-6 px-3 text-center space-y-3">
                <p className="text-xs text-[var(--tt-accent)] leading-relaxed">{error}</p>
                <button
                  type="button"
                  onClick={() => {
                    setLoading(true);
                    setRefreshKey((k) => k + 1);
                  }}
                  className="px-3 py-1.5 rounded-lg bg-[var(--tt-surface)] hover:bg-[var(--tt-surface-hover)] text-[var(--tt-text)] text-xs font-medium border border-[var(--tt-border)] transition-colors cursor-pointer"
                >
                  Retry
                </button>
              </div>
            ) : items.length === 0 ? (
              /* Empty state: You're all caught up with check icon */
              <div className="py-7 px-3 text-center space-y-2">
                <div className="w-9 h-9 rounded-full bg-[#34C759]/15 border border-[#34C759]/30 text-[var(--tt-green)] flex items-center justify-center mx-auto mb-1.5">
                  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M5 13l4 4L19 7" />
                  </svg>
                </div>
                <p className="text-sm font-medium text-[var(--tt-text)]">You&apos;re all caught up</p>
                <p className="text-[11px] text-[var(--tt-text-muted)]">No new notifications right now.</p>
              </div>
            ) : (
              /* Notification Items List */
              <ul className="space-y-1.5 max-h-[340px] overflow-y-auto pr-1 -mr-1">
                {items.map((item) => (
                  <li key={item.id}>
                    <button
                      type="button"
                      onClick={() => handleRowClick(item)}
                      className="w-full text-left p-2.5 rounded-xl bg-[var(--tt-surface)]/70 hover:bg-[var(--tt-surface)] border border-[var(--tt-border-subtle)] hover:border-[var(--tt-border-hover)] transition-all flex items-start justify-between gap-2.5 group cursor-pointer focus:outline-hidden focus:ring-1 focus:ring-[var(--tt-accent)]"
                    >
                      <div className="space-y-1 min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="text-xs font-semibold text-[var(--tt-text)] truncate group-hover:text-[var(--tt-text-strong)]">
                            {item.title}
                          </span>
                          {/* Signal red dot if unseen or action needed */}
                          {item.hasRedDot && (
                            <span
                              title={item.type === 'assigned_task' ? 'New assigned task' : 'Action needed'}
                              className="w-1.5 h-1.5 rounded-full bg-[var(--tt-accent)] shadow-[0_0_6px_var(--tt-accent)] shrink-0"
                            />
                          )}
                          {item.type === 'approved' && (
                            <span className="w-1.5 h-1.5 rounded-full bg-[var(--tt-green)] shadow-[0_0_6px_var(--tt-green)] shrink-0" />
                          )}
                        </div>
                        <p className="text-[11px] text-[var(--tt-text-muted)] truncate">{item.subtitle}</p>
                      </div>

                      <span className="text-[10px] text-[var(--tt-text-muted)] shrink-0 whitespace-nowrap pt-0.5 font-mono">
                        {item.dateStr}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {/* Footer links */}
          <div className="pt-3 mt-2 border-t border-[var(--tt-border-subtle)] flex items-center justify-between gap-2">
            <Link
              href="/progress"
              onClick={() => setIsOpen(false)}
              className="text-xs font-medium text-[var(--tt-text-muted)] hover:text-[var(--tt-text)] transition-colors cursor-pointer"
            >
              Task progress →
            </Link>
            {isAdmin && (
              <Link
                href="/admin"
                onClick={() => setIsOpen(false)}
                className="text-xs font-medium text-[var(--tt-accent)] hover:text-[var(--tt-accent-text)] transition-colors inline-flex items-center gap-1 cursor-pointer"
              >
                <span>Review all</span>
                <span>→</span>
              </Link>
            )}
          </div>
        </div>
      )}

      {/* Accessible Live Toast Region for newly assigned tasks */}
      {enableLiveMonitor && (
        <div role="region" aria-label="Task Notifications">
          <div className="sr-only" aria-live="polite" aria-atomic="true">
            {liveAnnouncement}
          </div>
          <div
            ref={toastPopoverRef}
            popover="manual"
            style={{ inset: 'auto 1rem 1rem auto', margin: 0 }}
            onMouseEnter={() => setToastPaused(true)}
            onMouseLeave={() => setToastPaused(false)}
            onFocusCapture={() => setToastPaused(true)}
            onBlurCapture={() => setToastPaused(false)}
            className="fixed bottom-4 right-4 w-[min(360px,calc(100vw-2rem))] bg-transparent border-0 p-0 m-0 flex flex-col gap-2.5 overflow-visible z-[60]"
          >
            {liveToasts.map((toast) => (
              <div
                key={toast.taskId}
                className="w-full rounded-2xl bg-[var(--tt-card)] border border-[var(--tt-border)] border-l-4 border-l-[var(--tt-accent)] shadow-[var(--tt-shadow-modal)] p-3.5 text-left"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex items-center gap-1.5">
                      <span className="w-2 h-2 rounded-full bg-[var(--tt-accent)] shrink-0" />
                      <span className="text-[10px] font-semibold uppercase tracking-wider text-[var(--tt-accent)]">
                        Task Assigned
                      </span>
                      <span className="text-[10px] text-[var(--tt-text-muted)] font-mono">
                        · {toast.dateStr}
                      </span>
                    </div>
                    <p className="text-xs font-semibold text-[var(--tt-text)] truncate">
                      {toast.title}
                    </p>
                    <p className="text-[11px] text-[var(--tt-text-muted)] truncate">
                      {toast.subtitle}
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => dismissToast(toast.taskId)}
                    aria-label="Close notification"
                    className="shrink-0 px-2 py-1 rounded-md text-[11px] font-medium text-[var(--tt-text-muted)] hover:text-[var(--tt-text)] hover:bg-[var(--tt-surface)] border border-transparent hover:border-[var(--tt-border-subtle)] transition-colors cursor-pointer"
                  >
                    Close
                  </button>
                </div>

                <div className="mt-2.5 flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      markTaskAsSeen(toast.taskId);
                      dismissToast(toast.taskId);
                      router.push(toast.href);
                    }}
                    className="px-2.5 py-1 rounded-lg bg-[var(--tt-accent)]/15 hover:bg-[var(--tt-accent)]/25 text-[var(--tt-accent)] text-[11px] font-semibold transition-colors cursor-pointer"
                  >
                    View task →
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

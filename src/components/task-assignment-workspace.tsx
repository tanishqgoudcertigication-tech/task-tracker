'use client';

import React, { useState, useEffect, useMemo, useId, useRef } from 'react';
import { DashboardShell } from '@/components/ui/dashboard-shell';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Modal } from '@/components/ui/modal';
import { Toast } from '@/components/ui/toast';
import { Skeleton } from '@/components/ui/skeleton';
import { EmptyState } from '@/components/ui/empty-state';
import { PhotoPicker, type SelectedPhotoAttachment } from '@/components/ui/photo-picker';
import { PhotoLightbox } from '@/components/ui/photo-lightbox';
import { AttachmentThumb } from '@/components/ui/attachment-thumb';
import { TaskProgressPill } from '@/components/ui/task-progress-pill';
import { useAuth } from '@/context/auth-context';
import { supabase, Profile } from '@/lib/supabase';
import { type TaskWithProgress } from '@/lib/task-progress';
import { uploadMultipleTaskPhotos } from '@/lib/photos';
import {
  extractFilesFromDrop,
  extractFilesFromFileList,
  partitionValidCsvFiles,
  type ExtractedFileItem,
} from '@/lib/file-upload';
import {
  summarizeAndPlanTasks,
  rebuildTaskSummary,
  type SummarizedTaskPlan,
  type SummarizedTaskItem,
} from '@/lib/task-summarizer';
import {
  coalesceRequest,
  getCachedValue,
  isCacheFresh,
  setCachedValue,
  invalidateCachePrefixes,
} from '@/lib/client-cache';
import { fetchTeamUsersCached, getAccessTokenCoalesced } from '@/lib/api-client';
import {
  getTodayIST,
  formatISTDisplayDate,
  formatMonthYear,
  getMonthDays,
} from '@/lib/date';
import { parseAndValidateCSV, CSVTaskRow } from '@/lib/csv';

const PAGE_SIZE = 50;

interface TaskAssignmentWorkspaceProps {
  isAdminView?: boolean;
}

/**
 * Shared task creation, assignment, photo attachment, and listing workspace
 * usable by all team members (/assign) as well as administrators (/admin/tasks).
 */
export function TaskAssignmentWorkspace({
  isAdminView = false,
}: TaskAssignmentWorkspaceProps) {
  const { profile } = useAuth();
  const fileInputId = useId();

  const [todayDate] = useState(() => getTodayIST());

  // All team members (admins & teammates) so anyone can assign to anyone
  const [members, setMembers] = useState<Profile[]>(
    () => getCachedValue<Profile[]>('shared:users') ?? []
  );
  const [pendingCount, setPendingCount] = useState(0);

  // Search filter
  const [searchQuery, setSearchQuery] = useState('');

  // Active tab: 'single' | 'summarize' | 'csv' (CSV shown only for admins)
  const [activeTab, setActiveTab] = useState<'single' | 'summarize' | 'csv'>('single');

  // Form state: Add task
  const [taskDate, setTaskDate] = useState(() => getTodayIST());
  const [taskTitle, setTaskTitle] = useState('');
  const [taskAssignee, setTaskAssignee] = useState<string>(''); // '' = Everyone
  const [repeatDaily, setRepeatDaily] = useState(false);
  const [repeatDays, setRepeatDays] = useState<number>(365);

  // Summarize & Validate brief state
  const [briefText, setBriefText] = useState('');
  const [briefDefaultDate, setBriefDefaultDate] = useState(() => getTodayIST());
  const [briefFallbackAssignee, setBriefFallbackAssignee] = useState<string>('');
  const [summarizeError, setSummarizeError] = useState<string | null>(null);
  const [summarizeSuccess, setSummarizeSuccess] = useState<string | null>(null);
  const [draftPlan, setDraftPlan] = useState<SummarizedTaskPlan | null>(null);
  const [validationOpen, setValidationOpen] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [validationSubmitted, setValidationSubmitted] = useState(false);
  const [confirmingBatch, setConfirmingBatch] = useState(false);

  const briefTextareaRef = useRef<HTMLTextAreaElement>(null);
  const validationDialogRef = useRef<HTMLDialogElement>(null);

  // Assignment multi-photo / folder state
  const [selectedPhotos, setSelectedPhotos] = useState<SelectedPhotoAttachment[]>([]);
  const selectedPhotosRef = useRef<SelectedPhotoAttachment[]>([]);

  const [submittingTask, setSubmittingTask] = useState(false);
  const [formSuccess, setFormSuccess] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  // CSV multi-file & folder upload state (admin only)
  const csvFolderInputId = useId();
  const [csvFilesLabel, setCsvFilesLabel] = useState<string | null>(null);
  const [csvDragging, setCsvDragging] = useState(false);
  const [csvRows, setCsvRows] = useState<CSVTaskRow[]>([]);
  const [csvHasErrors, setCsvHasErrors] = useState(false);
  const [csvErrorSummary, setCsvErrorSummary] = useState<string | null>(null);
  const [csvTotalValid, setCsvTotalValid] = useState(0);
  const [importingCsv, setImportingCsv] = useState(false);
  const [csvSuccess, setCsvSuccess] = useState<string | null>(null);

  // Task list filters & pagination
  const [currentYear, setCurrentYear] = useState(() => {
    const [y] = getTodayIST().split('-').map(Number);
    return y;
  });
  const [currentMonth, setCurrentMonth] = useState(() => {
    const [, m] = getTodayIST().split('-').map(Number);
    return m;
  });
  const [filterAssignee, setFilterAssignee] = useState<string>('all');
  const [currentPage, setCurrentPage] = useState(0);

  // Task list data (initialized from cache for instant route switching)
  const [initialTasksCache] = useState(() => {
    const [y, m] = getTodayIST().split('-').map(Number);
    const days = getMonthDays(y, m).length;
    const first = `${y}-${String(m).padStart(2, '0')}-01`;
    const last = `${y}-${String(m).padStart(2, '0')}-${String(days).padStart(2, '0')}`;
    return getCachedValue<TaskWithProgress[]>(`tasks-progress:${first}:${last}`);
  });
  const [tasks, setTasks] = useState<TaskWithProgress[]>(() => initialTasksCache ?? []);
  const [tasksLoading, setTasksLoading] = useState(() => !initialTasksCache);
  const [tasksError, setTasksError] = useState<string | null>(null);

  // Delete & lightbox modals
  const [taskToDelete, setTaskToDelete] = useState<TaskWithProgress | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [lightboxPhoto, setLightboxPhoto] = useState<{
    title: string;
    subtitle?: string | null;
    url: string | null;
    urls?: string[] | null;
  } | null>(null);

  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    selectedPhotosRef.current = selectedPhotos;
  }, [selectedPhotos]);

  // Clean up local object URLs when component unmounts
  useEffect(() => {
    return () => {
      for (const item of selectedPhotosRef.current) {
        URL.revokeObjectURL(item.previewUrl);
      }
    };
  }, []);

  const membersById = useMemo(() => {
    const map: Record<string, Profile> = {};
    for (const m of members) {
      map[m.id] = m;
    }
    return map;
  }, [members]);

  const membersByEmail = useMemo(() => {
    const map: Record<string, { id: string; name: string | null; email: string | null }> = {};
    for (const m of members) {
      if (m.email) {
        map[m.email.toLowerCase()] = {
          id: m.id,
          name: m.name,
          email: m.email,
        };
      }
    }
    return map;
  }, [members]);

  const getAccessToken = async (): Promise<string | null> => {
    return getAccessTokenCoalesced();
  };

  // Load all team members via shared deduplicated cache
  useEffect(() => {
    let ignore = false;

    async function loadMembers() {
      try {
        const users = await fetchTeamUsersCached();
        if (!ignore && users.length > 0) {
          setMembers(users);
        }
      } catch (err) {
        console.error('Error loading members:', err);
      }
    }

    loadMembers();
    return () => {
      ignore = true;
    };
  }, []);

  // Load pending submissions count for admin notification badge
  useEffect(() => {
    if (!isAdminView) return;
    async function loadPendingCount() {
      try {
        const { count } = await supabase
          .from('submissions')
          .select('*', { count: 'exact', head: true })
          .eq('status', 'pending');
        if (count !== null) setPendingCount(count);
      } catch {
        // ignore
      }
    }
    loadPendingCount();
  }, [isAdminView, refreshKey]);

  const daysInMonth = useMemo(
    () => getMonthDays(currentYear, currentMonth),
    [currentYear, currentMonth]
  );

  const firstDayOfMonth = `${currentYear}-${String(currentMonth).padStart(2, '0')}-01`;
  const lastDayOfMonth = `${currentYear}-${String(currentMonth).padStart(2, '0')}-${String(
    daysInMonth.length
  ).padStart(2, '0')}`;

  // Load month tasks enriched with photo URLs, assigner metadata, and live completion progress
  useEffect(() => {
    let ignore = false;
    const cacheKey = `tasks-progress:${firstDayOfMonth}:${lastDayOfMonth}`;

    async function fetchTasks() {
      const cached = getCachedValue<TaskWithProgress[]>(cacheKey);
      if (cached && refreshKey === 0) {
        setTasks(cached);
        setTasksLoading(false);
        if (isCacheFresh(cacheKey, 20_000)) {
          return;
        }
      }

      try {
        const token = await getAccessTokenCoalesced();
        if (!token) {
          if (!ignore) setTasksLoading(false);
          return;
        }

        const fetched = await coalesceRequest(cacheKey, async () => {
          const res = await fetch(
            `/api/tasks?startDate=${encodeURIComponent(firstDayOfMonth)}&endDate=${encodeURIComponent(lastDayOfMonth)}&includeProgress=1`,
            {
              headers: { Authorization: `Bearer ${token}` },
            }
          );
          const data = await res.json().catch(() => ({}));
          if (!res.ok) {
            throw new Error(data.error || 'Failed to load tasks.');
          }
          const rows = Array.isArray(data.tasks) ? (data.tasks as TaskWithProgress[]) : [];
          setCachedValue(cacheKey, rows);
          return rows;
        });

        if (!ignore) {
          setTasks(fetched);
          setTasksError(null);
          setTasksLoading(false);
        }
      } catch (err: unknown) {
        if (!ignore) {
          const msg = err instanceof Error ? err.message : 'Failed to load tasks.';
          setTasksError(msg);
          setTasksLoading(false);
        }
      }
    }

    fetchTasks();
    return () => {
      ignore = true;
    };
  }, [firstDayOfMonth, lastDayOfMonth, refreshKey]);

  // Filter & paginate client-side cleanly
  const filteredTasks = useMemo(() => {
    let list = tasks;

    if (filterAssignee === 'everyone') {
      list = list.filter((t) => !t.assigned_to);
    } else if (filterAssignee !== 'all') {
      list = list.filter((t) => t.assigned_to === filterAssignee);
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
          assignerName.toLowerCase().includes(q)
        );
      });
    }

    return list;
  }, [tasks, filterAssignee, searchQuery, membersById]);

  const totalPages = Math.max(1, Math.ceil(filteredTasks.length / PAGE_SIZE));
  const pagedTasks = useMemo(() => {
    const start = currentPage * PAGE_SIZE;
    return filteredTasks.slice(start, start + PAGE_SIZE);
  }, [filteredTasks, currentPage]);

  const clearSelectedPhoto = () => {
    for (const item of selectedPhotos) {
      URL.revokeObjectURL(item.previewUrl);
    }
    setSelectedPhotos([]);
  };

  const appendSelectedPhotos = (incoming: SelectedPhotoAttachment[]) => {
    setSelectedPhotos((prev) => [...prev, ...incoming].slice(0, 10));
  };

  const removeSelectedPhotoById = (id: string) => {
    setSelectedPhotos((prev) => {
      const target = prev.find((p) => p.id === id);
      if (target) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((p) => p.id !== id);
    });
  };

  // Handle single or daily recurring task creation (for anyone!)
  const handleCreateTask = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setFormSuccess(null);

    if (!taskTitle.trim()) {
      setFormError('Please enter a task title.');
      return;
    }

    if (repeatDaily && (!repeatDays || repeatDays < 1 || repeatDays > 3650)) {
      setFormError('Please select between 1 and 3650 repeat days.');
      return;
    }

    setSubmittingTask(true);

    try {
      const token = await getAccessToken();
      if (!token) {
        throw new Error('Your session expired. Please sign in again.');
      }

      const filesToUpload = selectedPhotos
        .map((item) => item.file)
        .filter((f): f is File => Boolean(f));
      let uploadedPhotoPaths: string[] = [];
      if (filesToUpload.length > 0) {
        const uploadResult = await uploadMultipleTaskPhotos(
          filesToUpload,
          'assigned',
          token
        );
        uploadedPhotoPaths = uploadResult.paths;
      }

      const res = await fetch('/api/tasks', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          title: taskTitle.trim(),
          date: taskDate,
          assignedTo: taskAssignee || null,
          repeatDaily,
          repeatDays,
          photoPath: uploadedPhotoPaths[0] ?? null,
          photoPaths: uploadedPhotoPaths.length > 0 ? uploadedPhotoPaths : undefined,
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'Failed to create task.');
      }

      const assigneeLabel = taskAssignee
        ? membersById[taskAssignee]?.name || membersById[taskAssignee]?.email || 'selected teammate'
        : 'Everyone';
      const photoNote =
        uploadedPhotoPaths.length === 1
          ? ' with photo'
          : uploadedPhotoPaths.length > 1
            ? ` with ${uploadedPhotoPaths.length} photos`
            : '';

      if (repeatDaily) {
        setFormSuccess(
          `Assigned ${data.count ?? repeatDays} recurring tasks for "${taskTitle.trim()}" to ${assigneeLabel}${photoNote}.`
        );
      } else {
        setFormSuccess(
          `Assigned "${taskTitle.trim()}" for ${taskDate} to ${assigneeLabel}${photoNote}.`
        );
      }

      setTaskTitle('');
      setRepeatDaily(false);
      clearSelectedPhoto();
      invalidateCachePrefixes(['tasks:', 'tasks-progress:', 'today:', 'calendar:', 'admin:', 'reports:', 'notifications:']);
      window.dispatchEvent(new CustomEvent('tasks-updated'));
      setRefreshKey((k) => k + 1);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to create task.';
      setFormError(msg);
    } finally {
      setSubmittingTask(false);
    }
  };

  // Multi-CSV / folder upload processor (admin view)
  const processCsvEntries = async (extracted: ExtractedFileItem[]) => {
    setCsvSuccess(null);
    setCsvErrorSummary(null);

    if (extracted.length === 0) {
      setCsvFilesLabel(null);
      setCsvRows([]);
      setCsvHasErrors(false);
      setCsvTotalValid(0);
      return;
    }

    const { accepted, rejected, truncatedCount } = partitionValidCsvFiles(extracted);
    if (accepted.length === 0) {
      setCsvFilesLabel(null);
      setCsvRows([]);
      setCsvHasErrors(true);
      setCsvTotalValid(0);
      setCsvErrorSummary(
        rejected[0]
          ? `No valid CSV files found (${rejected[0].name}: ${rejected[0].reason}).`
          : 'No valid .csv files found in selection.'
      );
      return;
    }

    const texts = await Promise.all(accepted.map((item) => item.file.text()));
    const mergedRows: CSVTaskRow[] = [];
    const errorNotes: string[] = [];
    let anyErrors = false;
    let validCount = 0;

    accepted.forEach((item, idx) => {
      const parsed = parseAndValidateCSV(texts[idx], membersByEmail);
      mergedRows.push(...parsed.rows);
      validCount += parsed.totalValid;
      if (parsed.hasErrors) {
        anyErrors = true;
        if (parsed.errorSummary) {
          errorNotes.push(
            accepted.length > 1 ? `${item.relativePath}: ${parsed.errorSummary}` : parsed.errorSummary
          );
        }
      }
    });

    if (rejected.length > 0) {
      errorNotes.push(
        `Skipped ${rejected.length} non-CSV or empty ${rejected.length === 1 ? 'file' : 'files'}`
      );
    }
    if (truncatedCount > 0) {
      errorNotes.push(`Processed first ${accepted.length} CSV files`);
    }

    setCsvFilesLabel(
      accepted.length === 1
        ? accepted[0].relativePath
        : `${accepted.length} CSV files (${mergedRows.length} rows)`
    );
    setCsvRows(mergedRows);
    setCsvHasErrors(anyErrors);
    setCsvTotalValid(validCount);
    setCsvErrorSummary(errorNotes.length > 0 ? errorNotes.join(' · ') : null);
  };

  const handleCSVChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const extracted = extractFilesFromFileList(e.target.files);
    void processCsvEntries(extracted);
    e.target.value = '';
  };

  const handleCSVDrop = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setCsvDragging(false);
    const extracted = await extractFilesFromDrop(e.dataTransfer);
    await processCsvEntries(extracted);
  };

  const handleConfirmCSV = async () => {
    if (csvRows.length === 0 || csvHasErrors) return;

    setImportingCsv(true);
    setCsvErrorSummary(null);

    try {
      const token = await getAccessToken();
      if (!token) throw new Error('Session expired.');

      const res = await fetch('/api/tasks', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          source: 'csv',
          tasks: csvRows.map((r) => ({
            date: r.date,
            title: r.title,
            assigned_to: r.assigned_to,
          })),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'CSV import failed.');

      setCsvSuccess(`Successfully imported ${data.count ?? csvRows.length} tasks from CSV!`);
      setCsvFilesLabel(null);
      setCsvRows([]);
      setCsvHasErrors(false);
      invalidateCachePrefixes(['tasks:', 'tasks-progress:', 'today:', 'calendar:', 'admin:', 'reports:', 'notifications:']);
      window.dispatchEvent(new CustomEvent('tasks-updated'));
      setRefreshKey((k) => k + 1);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'CSV import failed.';
      setCsvErrorSummary(msg);
    } finally {
      setImportingCsv(false);
    }
  };

  // Keep native <dialog> top-layer state synchronized with validationOpen
  useEffect(() => {
    const dialogEl = validationDialogRef.current;
    if (!dialogEl) return;

    if (validationOpen) {
      if (!dialogEl.open && typeof dialogEl.showModal === 'function') {
        dialogEl.showModal();
      }
    } else if (dialogEl.open) {
      dialogEl.close();
    }
  }, [validationOpen]);

  const handleSummarizeBrief = (e: React.FormEvent) => {
    e.preventDefault();
    setSummarizeError(null);
    setSummarizeSuccess(null);
    setValidationError(null);
    setValidationSubmitted(false);

    if (!briefText.trim()) {
      setSummarizeError('Please paste or type the task instructions to summarize.');
      briefTextareaRef.current?.focus();
      return;
    }

    const plan = summarizeAndPlanTasks({
      rawText: briefText,
      members,
      defaultDate: briefDefaultDate,
      defaultAssigneeId: briefFallbackAssignee || null,
      giverId: profile?.id ?? null,
    });

    if (plan.items.length === 0) {
      setSummarizeError('Could not extract actionable tasks from that text. Try separating items onto lines.');
      briefTextareaRef.current?.focus();
      return;
    }

    setDraftPlan(plan);
    setValidationOpen(true);
  };

  const updateDraftItem = (
    localId: string,
    patch: Partial<Pick<SummarizedTaskItem, 'title' | 'assignedTo' | 'date' | 'included'>>
  ) => {
    setDraftPlan((prev) => {
      if (!prev) return prev;
      const updatedItems = prev.items.map((item) => {
        if (item.localId !== localId) return item;
        const nextAssignedTo =
          patch.assignedTo !== undefined ? patch.assignedTo : item.assignedTo;
        const matchedMember = nextAssignedTo ? membersById[nextAssignedTo] : null;
        const nextAssignedLabel =
          patch.assignedTo !== undefined
            ? matchedMember
              ? matchedMember.name || matchedMember.email || 'Member'
              : 'Everyone'
            : item.assignedLabel;

        return {
          ...item,
          ...patch,
          assignedTo: nextAssignedTo,
          assignedLabel: nextAssignedLabel,
          matchConfidence:
            patch.assignedTo !== undefined ? 'matched' : item.matchConfidence,
        };
      });
      return rebuildTaskSummary(updatedItems, prev.sourceWordCount);
    });
    setValidationError(null);
  };

  const addManualDraftRow = () => {
    setDraftPlan((prev) => {
      if (!prev) return prev;
      const nextMember = briefFallbackAssignee ? membersById[briefFallbackAssignee] : null;
      const newItem: SummarizedTaskItem = {
        localId: `draft-custom-${Date.now()}`,
        title: '',
        sourceText: 'Added during validation',
        assignedTo: briefFallbackAssignee || null,
        assignedLabel: nextMember ? nextMember.name || nextMember.email || 'Member' : 'Everyone',
        matchConfidence: 'matched',
        date: briefDefaultDate,
        included: true,
      };
      return rebuildTaskSummary([...prev.items, newItem], prev.sourceWordCount);
    });
  };

  const handleConfirmValidatedBatch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draftPlan) return;
    setValidationSubmitted(true);
    setValidationError(null);

    const activeRows = draftPlan.items.filter((i) => i.included);
    if (activeRows.length === 0) {
      setValidationError('Select at least one task to assign.');
      return;
    }

    const blankRow = activeRows.find((r) => !r.title.trim());
    if (blankRow) {
      setValidationError('Every selected task needs a clear title before assigning.');
      const targetInput = validationDialogRef.current?.querySelector<HTMLInputElement>(
        `[data-draft-title="${blankRow.localId}"]`
      );
      targetInput?.focus();
      return;
    }

    setConfirmingBatch(true);
    try {
      const token = await getAccessToken();
      if (!token) throw new Error('Your session expired. Please sign in again.');

      const filesToUpload = selectedPhotos
        .map((item) => item.file)
        .filter((f): f is File => Boolean(f));
      let uploadedPhotoPaths: string[] = [];
      if (filesToUpload.length > 0) {
        const uploadResult = await uploadMultipleTaskPhotos(
          filesToUpload,
          'assigned',
          token
        );
        uploadedPhotoPaths = uploadResult.paths;
      }

      const res = await fetch('/api/tasks', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          source: 'summarizer',
          confirmedByGiver: true,
          batchSummary: draftPlan.overview,
          photoPath: uploadedPhotoPaths[0] ?? null,
          photoPaths: uploadedPhotoPaths.length > 0 ? uploadedPhotoPaths : undefined,
          tasks: activeRows.map((r) => ({
            date: r.date,
            title: r.title.trim(),
            assigned_to: r.assignedTo,
          })),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Failed to assign validated tasks.');

      const assignedCount = data.count ?? activeRows.length;
      setSummarizeSuccess(
        `Validated & assigned ${assignedCount} ${assignedCount === 1 ? 'task' : 'tasks'}: ${draftPlan.overview}`
      );
      setBriefText('');
      setDraftPlan(null);
      setValidationOpen(false);
      setValidationSubmitted(false);
      clearSelectedPhoto();
      invalidateCachePrefixes(['tasks:', 'tasks-progress:', 'today:', 'calendar:', 'admin:', 'reports:', 'notifications:']);
      window.dispatchEvent(new CustomEvent('tasks-updated'));
      setRefreshKey((k) => k + 1);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to assign validated tasks.';
      setValidationError(msg);
    } finally {
      setConfirmingBatch(false);
    }
  };

  const handleDeleteTask = async () => {
    if (!taskToDelete) return;
    setDeleting(true);
    setDeleteError(null);

    try {
      const token = await getAccessToken();
      if (!token) throw new Error('Session expired.');

      const res = await fetch(`/api/tasks?id=${encodeURIComponent(taskToDelete.id)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Failed to delete task.');

      setTaskToDelete(null);
      if (pagedTasks.length === 1 && currentPage > 0) {
        setCurrentPage((p) => p - 1);
      }
      invalidateCachePrefixes(['tasks:', 'tasks-progress:', 'today:', 'calendar:', 'admin:', 'reports:', 'notifications:']);
      window.dispatchEvent(new CustomEvent('tasks-updated'));
      setRefreshKey((k) => k + 1);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to delete task.';
      setDeleteError(msg);
    } finally {
      setDeleting(false);
    }
  };

  const handlePrevMonth = () => {
    setCurrentPage(0);
    if (currentMonth === 1) {
      setCurrentYear((y) => y - 1);
      setCurrentMonth(12);
    } else {
      setCurrentMonth((m) => m - 1);
    }
  };

  const handleNextMonth = () => {
    setCurrentPage(0);
    if (currentMonth === 12) {
      setCurrentYear((y) => y + 1);
      setCurrentMonth(1);
    } else {
      setCurrentMonth((m) => m + 1);
    }
  };

  const isAdmin = profile?.role === 'admin';

  return (
    <DashboardShell
      searchPlaceholder="Search tasks, assignees, or dates..."
      searchValue={searchQuery}
      onSearchChange={(q) => {
        setSearchQuery(q);
        setCurrentPage(0);
      }}
      pendingCount={pendingCount}
    >
      <div className="space-y-6">
        {/* Page Heading */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-1">
          <div>
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-[var(--tt-text-strong)]">
              {isAdminView ? 'Task Management' : 'Assign Tasks'}
            </h1>
            <p className="text-xs text-[var(--tt-text-muted)] mt-0.5">
              Assign tasks to anyone on the team and optionally attach a reference photo &middot; {formatISTDisplayDate(todayDate)}
            </p>
          </div>
        </div>

        {/* Create / Assign Task Card */}
        <Card className="space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[var(--tt-border-subtle)] pb-4">
            <div>
              <h2 className="text-base font-semibold text-[var(--tt-text-strong)]">
                Create & Assign Task
              </h2>
              <p className="text-xs text-[var(--tt-text-muted)]">
                Assign to any teammate, admin, or Everyone with an optional task photo
              </p>
            </div>

            <div className="flex flex-wrap items-center p-1 bg-[var(--tt-surface)] rounded-xl border border-[var(--tt-border-subtle)] self-start gap-1">
              <button
                type="button"
                onClick={() => setActiveTab('single')}
                className={`px-3.5 py-1.5 rounded-lg text-xs font-medium transition-all cursor-pointer ${
                  activeTab === 'single'
                    ? 'bg-[var(--tt-accent)] text-white shadow-sm'
                    : 'text-[var(--tt-text-muted)] hover:text-[var(--tt-text-strong)]'
                }`}
              >
                Single / Repeat Task
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('summarize')}
                className={`px-3.5 py-1.5 rounded-lg text-xs font-medium transition-all cursor-pointer ${
                  activeTab === 'summarize'
                    ? 'bg-[var(--tt-accent)] text-white shadow-sm'
                    : 'text-[var(--tt-text-muted)] hover:text-[var(--tt-text-strong)]'
                }`}
              >
                Summarize &amp; Assign
              </button>
              {isAdminView && (
                <button
                  type="button"
                  onClick={() => setActiveTab('csv')}
                  className={`px-3.5 py-1.5 rounded-lg text-xs font-medium transition-all cursor-pointer ${
                    activeTab === 'csv'
                      ? 'bg-[var(--tt-accent)] text-white shadow-sm'
                      : 'text-[var(--tt-text-muted)] hover:text-[var(--tt-text-strong)]'
                  }`}
                >
                  CSV Upload
                </button>
              )}
            </div>
          </div>

          {activeTab === 'single' ? (
            <form onSubmit={handleCreateTask} className="space-y-5">
              {formError && <Toast type="error" message={formError} />}
              {formSuccess && <Toast type="success" message={formSuccess} />}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label
                    htmlFor="assign-task-date"
                    className="block text-xs font-medium text-[var(--tt-text-muted)] mb-1.5"
                  >
                    Date (IST)
                  </label>
                  <input
                    id="assign-task-date"
                    type="date"
                    required
                    value={taskDate}
                    onChange={(e) => setTaskDate(e.target.value)}
                    className="w-full min-h-[44px] rounded-xl border border-[var(--tt-border)] bg-[var(--tt-surface)] px-3.5 py-2.5 text-xs text-[var(--tt-text)] focus:border-[var(--tt-accent)] focus:ring-1 focus:ring-[var(--tt-accent)] focus:outline-none transition-all"
                  />
                </div>

                <div>
                  <label
                    htmlFor="assign-task-title"
                    className="block text-xs font-medium text-[var(--tt-text-muted)] mb-1.5"
                  >
                    Task Title
                  </label>
                  <input
                    id="assign-task-title"
                    type="text"
                    required
                    placeholder="e.g. Inspect floor inventory"
                    value={taskTitle}
                    onChange={(e) => setTaskTitle(e.target.value)}
                    className="w-full min-h-[44px] rounded-xl border border-[var(--tt-border)] bg-[var(--tt-surface)] px-3.5 py-2.5 text-xs text-[var(--tt-text)] placeholder-[var(--tt-text-muted)]/50 focus:border-[var(--tt-accent)] focus:ring-1 focus:ring-[var(--tt-accent)] focus:outline-none transition-all"
                  />
                  {(taskTitle.includes('\n') || taskTitle.length > 80) && (
                    <button
                      type="button"
                      onClick={() => {
                        setBriefText(taskTitle);
                        setBriefDefaultDate(taskDate);
                        setBriefFallbackAssignee(taskAssignee);
                        setActiveTab('summarize');
                      }}
                      className="mt-1.5 text-[11px] font-medium text-[var(--tt-accent)] hover:underline cursor-pointer"
                    >
                      Long note detected — Summarize &amp; validate per assignee →
                    </button>
                  )}
                </div>

                <div>
                  <label
                    htmlFor="assign-task-assignee"
                    className="block text-xs font-medium text-[var(--tt-text-muted)] mb-1.5"
                  >
                    Assign To
                  </label>
                  <select
                    id="assign-task-assignee"
                    value={taskAssignee}
                    onChange={(e) => setTaskAssignee(e.target.value)}
                    className="w-full min-h-[44px] rounded-xl border border-[var(--tt-border)] bg-[var(--tt-surface)] px-3.5 py-2.5 text-xs text-[var(--tt-text)] focus:border-[var(--tt-accent)] focus:ring-1 focus:ring-[var(--tt-accent)] focus:outline-none transition-all"
                  >
                    <option value="">Everyone (Unassigned)</option>
                    {members.map((m) => (
                      <option key={m.id} value={m.id}>
                        {(m.name || m.email || 'Member')}
                        {m.id === profile?.id ? ' (You)' : m.role === 'admin' ? ' (Admin)' : ''}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Optional Multi-File / Folder Reference Photos for Task */}
              <PhotoPicker
                multiple
                label="Task Reference Photos or Folder (Optional)"
                attachments={selectedPhotos}
                disabled={submittingTask}
                onSelectFiles={appendSelectedPhotos}
                onRemoveItem={removeSelectedPhotoById}
                onClearAll={clearSelectedPhoto}
              />

              {/* Repeat Daily Option & Submit */}
              <div className="pt-4 border-t border-[var(--tt-border-subtle)] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <label className="flex items-center gap-3 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={repeatDaily}
                    onChange={(e) => setRepeatDaily(e.target.checked)}
                    className="w-4 h-4 rounded border-[var(--tt-border)] bg-[var(--tt-surface)] text-[var(--tt-accent)] focus:ring-[var(--tt-accent)] accent-[var(--tt-accent)]"
                  />
                  <span className="text-xs font-medium text-[var(--tt-text)]">
                    Repeat daily (bulk generate)
                  </span>
                </label>

                {repeatDaily && (
                  <div className="flex items-center gap-2">
                    <label htmlFor="assign-repeat-days" className="text-xs text-[var(--tt-text-muted)]">
                      Number of days:
                    </label>
                    <input
                      id="assign-repeat-days"
                      type="number"
                      min={1}
                      max={3650}
                      value={repeatDays}
                      onChange={(e) => setRepeatDays(parseInt(e.target.value, 10) || 1)}
                      className="w-24 min-h-[38px] rounded-xl border border-[var(--tt-border)] bg-[var(--tt-surface)] px-3 py-1.5 text-xs text-[var(--tt-text)] focus:border-[var(--tt-accent)] focus:ring-1 focus:ring-[var(--tt-accent)] focus:outline-none"
                    />
                  </div>
                )}

                <Button
                  type="submit"
                  variant="primary"
                  loading={submittingTask}
                  className="sm:ml-auto"
                >
                  {repeatDaily ? `Assign ${repeatDays} Daily Tasks` : 'Assign Task'}
                </Button>
              </div>
            </form>
          ) : activeTab === 'summarize' ? (
            <form onSubmit={handleSummarizeBrief} className="space-y-5" noValidate>
              {summarizeError && <Toast type="error" message={summarizeError} />}
              {summarizeSuccess && (
                <div role="status" aria-live="polite">
                  <Toast type="success" message={summarizeSuccess} />
                </div>
              )}

              <div>
                <label
                  htmlFor="summarize-brief-input"
                  className="block text-xs font-medium text-[var(--tt-text-muted)] mb-1.5"
                >
                  Full Task Brief or Instructions <span aria-hidden="true">*</span>
                </label>
                <textarea
                  ref={briefTextareaRef}
                  id="summarize-brief-input"
                  name="brief"
                  required
                  rows={5}
                  value={briefText}
                  onChange={(e) => {
                    setBriefText(e.target.value);
                    if (summarizeError) setSummarizeError(null);
                  }}
                  aria-describedby="summarize-brief-help"
                  placeholder="Example: Tomorrow morning Alice needs to inspect floor inventory and check fire exits. Bob should prepare the weekly billing report, and everyone must update shift logs."
                  className="w-full rounded-xl border border-[var(--tt-border)] bg-[var(--tt-surface)] px-3.5 py-3 text-sm text-[var(--tt-text)] placeholder-[var(--tt-text-muted)]/50 focus:border-[var(--tt-accent)] focus:ring-1 focus:ring-[var(--tt-accent)] focus:outline-none transition-all resize-y"
                />
                <p id="summarize-brief-help" className="mt-1.5 text-[11px] text-[var(--tt-text-muted)]">
                  Paste full notes or multi-person instructions. We will generate a total summary, match each task to the right person, and ask you to validate everything before assigning.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label
                    htmlFor="brief-default-date"
                    className="block text-xs font-medium text-[var(--tt-text-muted)] mb-1.5"
                  >
                    Default Date (IST)
                  </label>
                  <input
                    id="brief-default-date"
                    name="defaultDate"
                    type="date"
                    value={briefDefaultDate}
                    onChange={(e) => setBriefDefaultDate(e.target.value)}
                    className="w-full min-h-[44px] rounded-xl border border-[var(--tt-border)] bg-[var(--tt-surface)] px-3.5 py-2.5 text-xs text-[var(--tt-text)] focus:border-[var(--tt-accent)] focus:ring-1 focus:ring-[var(--tt-accent)] focus:outline-none transition-all"
                  />
                </div>

                <div>
                  <label
                    htmlFor="brief-fallback-assignee"
                    className="block text-xs font-medium text-[var(--tt-text-muted)] mb-1.5"
                  >
                    Default Assignee (When Person Not Named)
                  </label>
                  <select
                    id="brief-fallback-assignee"
                    name="defaultAssignee"
                    value={briefFallbackAssignee}
                    onChange={(e) => setBriefFallbackAssignee(e.target.value)}
                    className="w-full min-h-[44px] rounded-xl border border-[var(--tt-border)] bg-[var(--tt-surface)] px-3.5 py-2.5 text-xs text-[var(--tt-text)] focus:border-[var(--tt-accent)] focus:ring-1 focus:ring-[var(--tt-accent)] focus:outline-none transition-all"
                  >
                    <option value="">Everyone (Flag for review)</option>
                    {members.map((m) => (
                      <option key={m.id} value={m.id}>
                        {(m.name || m.email || 'Member')}
                        {m.id === profile?.id ? ' (You)' : m.role === 'admin' ? ' (Admin)' : ''}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <PhotoPicker
                multiple
                label="Shared Reference Photos or Folder (Optional)"
                attachments={selectedPhotos}
                disabled={confirmingBatch}
                onSelectFiles={appendSelectedPhotos}
                onRemoveItem={removeSelectedPhotoById}
                onClearAll={clearSelectedPhoto}
              />

              <div className="pt-4 border-t border-[var(--tt-border-subtle)] flex items-center justify-between gap-3">
                <span className="text-[11px] text-[var(--tt-text-muted)]">
                  Step 1 of 2: Summarize &amp; verify assignees before saving
                </span>
                <Button type="submit" variant="primary">
                  Summarize &amp; Validate Assignments →
                </Button>
              </div>
            </form>
          ) : (
            <div className="space-y-5">
              {csvSuccess && <Toast type="success" message={csvSuccess} />}
              {csvErrorSummary && <Toast type="error" message={csvErrorSummary} />}

              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setCsvDragging(true);
                }}
                onDragLeave={(e) => {
                  if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                    setCsvDragging(false);
                  }
                }}
                onDrop={(e) => void handleCSVDrop(e)}
                className="space-y-2"
              >
                <div
                  className={`group relative w-full p-7 rounded-2xl border-2 border-dashed transition-all flex flex-col items-center justify-center text-center ${
                    csvDragging
                      ? 'border-[var(--tt-accent)] bg-[var(--tt-accent)]/10'
                      : 'border-[var(--tt-border)] hover:border-[var(--tt-accent)] bg-[var(--tt-surface)]/40 hover:bg-[var(--tt-surface)]/70'
                  }`}
                >
                  <div className="w-12 h-12 rounded-full bg-[var(--tt-card)] border border-[var(--tt-border-subtle)] flex items-center justify-center mb-3">
                    <svg className="w-5 h-5 text-[var(--tt-text-muted)]" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.5" d="M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5m-13.5-9L12 3m0 0l4.5 4.5M12 3v13.5" />
                    </svg>
                  </div>
                  <span className="text-xs font-medium text-[var(--tt-text)] block mb-1">
                    {csvFilesLabel
                      ? csvFilesLabel
                      : csvDragging
                        ? 'Drop CSV files or folder here'
                        : 'Drop CSV files/folder here, or choose below'}
                  </span>
                  <span className="text-[11px] text-[var(--tt-text-muted)] mb-3">
                    Columns required: <code className="bg-[var(--tt-card)] px-1.5 py-0.5 rounded text-[var(--tt-text)] border border-[var(--tt-border-subtle)]">date,title,assigned_email</code>
                  </span>
                  <div className="flex flex-wrap items-center justify-center gap-2.5">
                    <label
                      htmlFor={fileInputId}
                      className="px-3.5 py-1.5 rounded-xl bg-[var(--tt-card)] border border-[var(--tt-border)] hover:border-[var(--tt-accent)] text-xs font-medium text-[var(--tt-text)] transition-colors cursor-pointer"
                    >
                      Choose CSV file(s)
                    </label>
                    <label
                      htmlFor={csvFolderInputId}
                      className="px-3.5 py-1.5 rounded-xl bg-[var(--tt-card)] border border-[var(--tt-border)] hover:border-[var(--tt-accent)] text-xs font-medium text-[var(--tt-text)] transition-colors cursor-pointer"
                    >
                      Upload CSV folder
                    </label>
                  </div>
                </div>
                <input
                  id={fileInputId}
                  type="file"
                  multiple
                  accept=".csv,text/csv"
                  onChange={handleCSVChange}
                  className="sr-only"
                />
                <input
                  ref={(el) => {
                    if (el) {
                      el.setAttribute('webkitdirectory', '');
                      el.setAttribute('directory', '');
                    }
                  }}
                  id={csvFolderInputId}
                  type="file"
                  multiple
                  aria-label="Upload folder containing CSV files"
                  onChange={handleCSVChange}
                  className="sr-only"
                />
              </div>

              {csvRows.length > 0 && (
                <div className="space-y-4 pt-2">
                  <div className="flex items-center justify-between text-xs text-[var(--tt-text-muted)]">
                    <span>
                      Preview: {csvRows.length} rows ({csvTotalValid} valid)
                    </span>
                    {csvHasErrors ? (
                      <span className="text-[var(--tt-accent)] font-semibold flex items-center gap-1.5">
                        <span className="w-1.5 h-1.5 rounded-full bg-[var(--tt-accent)]" />
                        Errors detected. Fix rows before confirming.
                      </span>
                    ) : (
                      <span className="text-[var(--tt-green)] font-semibold flex items-center gap-1.5">
                        <span className="w-1.5 h-1.5 rounded-full bg-[var(--tt-green)]" />
                        All rows validated.
                      </span>
                    )}
                  </div>

                  <div className="max-h-64 overflow-y-auto rounded-xl border border-[var(--tt-border-subtle)] bg-[var(--tt-bg)]">
                    <table className="w-full text-left text-xs border-collapse">
                      <thead className="sticky top-0 bg-[var(--tt-surface)] border-b border-[var(--tt-border-subtle)] text-[11px] font-medium tracking-wide uppercase text-[var(--tt-text-muted)]">
                        <tr>
                          <th className="p-3">Date</th>
                          <th className="p-3">Title</th>
                          <th className="p-3">Assignee Email</th>
                          <th className="p-3">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--tt-border-subtle)]">
                        {csvRows.map((row, idx) => (
                          <tr
                            key={idx}
                            className={row.error ? 'bg-[#FF3B30]/10' : 'hover:bg-[var(--tt-surface)]/40'}
                          >
                            <td className="p-3 font-mono text-[11px] text-[var(--tt-text)]">{row.date}</td>
                            <td className="p-3 text-[var(--tt-text)]">{row.title}</td>
                            <td className="p-3 text-[var(--tt-text-muted)]">
                              {row.assigned_email || <span className="italic">Everyone</span>}
                            </td>
                            <td className="p-3">
                              {row.error ? (
                                <span className="text-[var(--tt-accent)] font-medium">{row.error}</span>
                              ) : (
                                <span className="text-[var(--tt-green)] font-medium">Valid</span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  <div className="flex justify-end gap-3 pt-2">
                    <Button
                      variant="secondary"
                      onClick={() => {
                        setCsvFilesLabel(null);
                        setCsvErrorSummary(null);
                        setCsvTotalValid(0);
                        setCsvRows([]);
                        setCsvHasErrors(false);
                      }}
                    >
                      Clear
                    </Button>
                    <Button
                      variant="primary"
                      loading={importingCsv}
                      disabled={csvHasErrors || csvRows.length === 0}
                      onClick={handleConfirmCSV}
                    >
                      Confirm & Import {csvRows.length} Tasks
                    </Button>
                  </div>
                </div>
              )}
            </div>
          )}
        </Card>

        {/* Task List View */}
        <Card className="space-y-5">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-[var(--tt-border-subtle)] pb-4">
            <div>
              <h2 className="text-base font-semibold text-[var(--tt-text-strong)]">
                Assigned Tasks
              </h2>
              <p className="text-xs text-[var(--tt-text-muted)]">
                {filteredTasks.length} {filteredTasks.length === 1 ? 'task' : 'tasks'} in {formatMonthYear(currentYear, currentMonth - 1)}
              </p>
            </div>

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
                aria-label="Filter by assignee"
                value={filterAssignee}
                onChange={(e) => {
                  setFilterAssignee(e.target.value);
                  setCurrentPage(0);
                }}
                className="min-h-[38px] rounded-xl border border-[var(--tt-border)] bg-[var(--tt-surface)] px-3 py-1.5 text-xs text-[var(--tt-text)] focus:border-[var(--tt-accent)] focus:ring-1 focus:ring-[var(--tt-accent)] focus:outline-none"
              >
                <option value="all">All Assignees</option>
                <option value="everyone">Everyone (Unassigned)</option>
                {members.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name || m.email}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {tasksError && <Toast type="error" message={tasksError} />}

          {tasksLoading ? (
            <div className="space-y-3">
              {[...Array(5)].map((_, i) => (
                <Skeleton key={i} className="h-12 w-full rounded-xl" />
              ))}
            </div>
          ) : pagedTasks.length === 0 ? (
            <EmptyState
              title="No tasks found"
              description={
                searchQuery
                  ? `No tasks match "${searchQuery}" in ${formatMonthYear(currentYear, currentMonth - 1)}.`
                  : `No tasks scheduled for ${formatMonthYear(currentYear, currentMonth - 1)}.`
              }
            />
          ) : (
            <>
              {/* Desktop Table */}
              <div className="hidden sm:block overflow-x-auto rounded-[14px] border border-[var(--tt-border-subtle)] bg-[var(--tt-bg)]">
                <table className="w-full text-left text-xs border-collapse">
                  <thead className="bg-[var(--tt-surface)] border-b border-[var(--tt-border-subtle)] text-[11px] font-medium tracking-wide uppercase text-[var(--tt-text-muted)]">
                    <tr>
                      <th scope="col" className="p-3.5 min-w-[120px]">Date</th>
                      <th scope="col" className="p-3.5">Task</th>
                      <th scope="col" className="p-3.5 min-w-[100px]">Photos</th>
                      <th scope="col" className="p-3.5 min-w-[140px]">Assignee</th>
                      <th scope="col" className="p-3.5 min-w-[165px]">Progress</th>
                      <th scope="col" className="p-3.5 text-right min-w-[100px]">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--tt-border-subtle)]">
                    {pagedTasks.map((task) => {
                      const assignee = task.assigned_to ? membersById[task.assigned_to] : null;
                      const isToday = task.date === todayDate;
                      const canDelete = isAdmin || (Boolean(profile?.id) && task.assigned_by === profile?.id);

                      return (
                        <tr key={task.id} className="hover:bg-[var(--tt-surface)]/40 transition-colors">
                          <td className="p-3.5 font-mono text-[11px] text-[var(--tt-text)]">
                            <span className="flex items-center gap-2">
                              {task.date}
                              {isToday && (
                                <span className="w-2 h-2 rounded-full bg-[var(--tt-accent)] shadow-[0_0_6px_var(--tt-accent)]" />
                              )}
                            </span>
                          </td>
                          <td className="p-3.5">
                            <p className="font-medium text-[var(--tt-text)]">{task.title}</p>
                            {task.assigned_by_name && (
                              <p className="text-[11px] text-[var(--tt-text-muted)] mt-0.5">
                                Assigned by {task.assigned_by_name}
                              </p>
                            )}
                          </td>
                          <td className="p-3.5">
                            <div className="flex items-center gap-1.5">
                              {task.photo_url && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setLightboxPhoto({
                                      title: `${task.title} — Reference Photos`,
                                      subtitle: `${task.date}${task.assigned_by_name ? ` · Assigned by ${task.assigned_by_name}` : ''}`,
                                      url: task.photo_url ?? null,
                                      urls: task.photo_urls ?? (task.photo_url ? [task.photo_url] : null),
                                    })
                                  }
                                  aria-label={`View assigned file for ${task.title}`}
                                  className="relative rounded-lg overflow-hidden border border-[var(--tt-border)] hover:border-[var(--tt-accent)] transition-colors cursor-pointer"
                                >
                                  <AttachmentThumb
                                    src={task.photo_url}
                                    alt={`Task reference file for ${task.title}`}
                                    size={36}
                                    className="w-9 h-9 object-cover"
                                  />
                                  {task.photo_urls && task.photo_urls.length > 1 && (
                                    <span className="absolute bottom-0 right-0 px-1 bg-black/75 text-white text-[9px] font-bold rounded-tl">
                                      +{task.photo_urls.length - 1}
                                    </span>
                                  )}
                                </button>
                              )}
                              {task.completion_photo_url && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setLightboxPhoto({
                                      title: `${task.title} — Completion Proof`,
                                      subtitle: `${task.date} · Submitted Proof`,
                                      url: task.completion_photo_url ?? null,
                                    })
                                  }
                                  aria-label={`View completion proof for ${task.title}`}
                                  className="rounded-lg overflow-hidden border border-[#34C759]/50 hover:border-[#34C759] transition-colors cursor-pointer"
                                >
                                  <AttachmentThumb
                                    src={task.completion_photo_url}
                                    alt={`Completion proof for ${task.title}`}
                                    size={36}
                                    className="w-9 h-9 object-cover"
                                  />
                                </button>
                              )}
                              {!task.photo_url && !task.completion_photo_url && (
                                <span className="text-[11px] text-[var(--tt-text-muted)]">&mdash;</span>
                              )}
                            </div>
                          </td>
                          <td className="p-3.5">
                            {assignee ? (
                              <Badge
                                status={assignee.role === 'admin' ? 'pending' : 'teammate'}
                                label={assignee.name || assignee.email || 'Member'}
                              />
                            ) : (
                              <span className="text-[11px] text-[var(--tt-text-muted)] italic">Everyone</span>
                            )}
                          </td>
                          <td className="p-3.5">
                            <TaskProgressPill
                              state={task.progress_state || 'awaiting'}
                              label={task.progress_label || 'In Progress'}
                              percent={task.completion_percent ?? 0}
                              taskTitle={task.title}
                            />
                          </td>
                          <td className="p-3.5 text-right">
                            {canDelete ? (
                              <Button
                                variant="danger"
                                size="sm"
                                onClick={() => setTaskToDelete(task)}
                              >
                                Delete
                              </Button>
                            ) : (
                              <span className="text-[11px] text-[var(--tt-text-muted)]">&mdash;</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Mobile Cards */}
              <div className="sm:hidden space-y-3">
                {pagedTasks.map((task) => {
                  const assignee = task.assigned_to ? membersById[task.assigned_to] : null;
                  const isToday = task.date === todayDate;
                  const canDelete = isAdmin || (Boolean(profile?.id) && task.assigned_by === profile?.id);

                  return (
                    <div
                      key={task.id}
                      className="p-4 rounded-xl bg-[var(--tt-surface)] border border-[var(--tt-border-subtle)] space-y-2.5 shadow-sm"
                    >
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-mono text-[11px] text-[var(--tt-text-muted)] flex items-center gap-1.5">
                          {task.date}
                          {isToday && (
                            <span className="w-1.5 h-1.5 rounded-full bg-[var(--tt-accent)] shadow-[0_0_6px_var(--tt-accent)]" />
                          )}
                        </span>
                        {assignee ? (
                          <Badge
                            status={assignee.role === 'admin' ? 'pending' : 'teammate'}
                            label={assignee.name || assignee.email || 'Member'}
                          />
                        ) : (
                          <span className="text-[11px] text-[var(--tt-text-muted)] italic">Everyone</span>
                        )}
                      </div>

                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-[var(--tt-text)]">{task.title}</p>
                          {task.assigned_by_name && (
                            <p className="text-[11px] text-[var(--tt-text-muted)] mt-0.5">
                              Assigned by {task.assigned_by_name}
                            </p>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          {task.photo_url && (
                            <button
                              type="button"
                              onClick={() =>
                                setLightboxPhoto({
                                  title: `${task.title} — Reference Photo`,
                                  subtitle: `${task.date}${task.assigned_by_name ? ` · Assigned by ${task.assigned_by_name}` : ''}`,
                                  url: task.photo_url ?? null,
                                })
                              }
                              aria-label={`View assigned photo for ${task.title}`}
                              className="shrink-0 rounded-lg overflow-hidden border border-[var(--tt-border)]"
                            >
                              {/* eslint-disable-next-line @next/next/no-img-element */}
                              <img
                                src={task.photo_url}
                                alt={`Task reference photo for ${task.title}`}
                                width={44}
                                height={44}
                                loading="lazy"
                                className="w-11 h-11 object-cover"
                              />
                            </button>
                          )}
                          {task.completion_photo_url && (
                            <button
                              type="button"
                              onClick={() =>
                                setLightboxPhoto({
                                  title: `${task.title} — Completion Photo`,
                                  subtitle: `${task.date} · Submitted Proof`,
                                  url: task.completion_photo_url ?? null,
                                })
                              }
                              aria-label={`View completion photo for ${task.title}`}
                              className="shrink-0 rounded-lg overflow-hidden border border-[#34C759]/50"
                            >
                              {/* eslint-disable-next-line @next/next/no-img-element */}
                              <img
                                src={task.completion_photo_url}
                                alt={`Completion proof photo for ${task.title}`}
                                width={44}
                                height={44}
                                loading="lazy"
                                className="w-11 h-11 object-cover"
                              />
                            </button>
                          )}
                        </div>
                      </div>

                      <TaskProgressPill
                        state={task.progress_state || 'awaiting'}
                        label={task.progress_label || 'In Progress'}
                        percent={task.completion_percent ?? 0}
                        taskTitle={task.title}
                      />

                      {canDelete && (
                        <div className="pt-2 flex justify-end border-t border-[var(--tt-border-subtle)]">
                          <Button
                            variant="danger"
                            size="sm"
                            onClick={() => setTaskToDelete(task)}
                          >
                            Delete Task
                          </Button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {totalPages > 1 && (
                <div className="flex items-center justify-between text-xs text-[var(--tt-text-muted)] pt-3 border-t border-[var(--tt-border-subtle)]">
                  <span>
                    Page {currentPage + 1} of {totalPages}
                  </span>
                  <div className="flex items-center gap-2">
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={currentPage === 0}
                      onClick={() => setCurrentPage((p) => p - 1)}
                    >
                      Previous
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={currentPage + 1 >= totalPages}
                      onClick={() => setCurrentPage((p) => p + 1)}
                    >
                      Next
                    </Button>
                  </div>
                </div>
              )}
            </>
          )}
        </Card>
      </div>

      {/* Delete Confirmation Modal */}
      <Modal
        isOpen={Boolean(taskToDelete)}
        onClose={() => {
          setTaskToDelete(null);
          setDeleteError(null);
        }}
        title="Delete Task"
      >
        {taskToDelete && (
          <div className="space-y-4">
            <p className="text-xs text-[var(--tt-text)] leading-relaxed">
              Are you sure you want to delete{' '}
              <strong className="text-[var(--tt-text-strong)]">&quot;{taskToDelete.title}&quot;</strong>{' '}
              scheduled for{' '}
              <span className="font-mono text-[var(--tt-accent)]">{taskToDelete.date}</span>?
            </p>
            {deleteError && <Toast type="error" message={deleteError} />}
            <div className="flex items-center justify-end gap-3 pt-2">
              <Button
                variant="secondary"
                disabled={deleting}
                onClick={() => {
                  setTaskToDelete(null);
                  setDeleteError(null);
                }}
              >
                Cancel
              </Button>
              <Button
                variant="danger"
                loading={deleting}
                onClick={handleDeleteTask}
              >
                Delete Task
              </Button>
            </div>
          </div>
        )}
      </Modal>

      {/* Photo Lightbox Modal */}
      <PhotoLightbox
        open={Boolean(lightboxPhoto)}
        onClose={() => setLightboxPhoto(null)}
        title={lightboxPhoto?.title || 'Task Photo'}
        subtitle={lightboxPhoto?.subtitle}
        imageUrl={lightboxPhoto?.url ?? null}
        imageUrls={lightboxPhoto?.urls}
      />

      {/* Native <dialog> Validation Modal for Summarized Task Assignments */}
      <dialog
        ref={validationDialogRef}
        aria-labelledby="validate-tasks-title"
        onCancel={(e) => {
          if (confirmingBatch) {
            e.preventDefault();
            return;
          }
          setValidationOpen(false);
        }}
        className="m-auto p-0 bg-transparent border-0 max-w-3xl w-[calc(100vw-2rem)] text-[var(--tt-text)]"
      >
        {draftPlan && (
          <form
            onSubmit={handleConfirmValidatedBatch}
            noValidate
            className="bg-[var(--tt-card)] border border-[var(--tt-border)] rounded-[18px] shadow-[var(--tt-shadow-modal)] flex flex-col max-h-[85vh] overflow-hidden"
          >
            {/* Header */}
            <div className="flex items-start justify-between gap-3 px-6 py-4 border-b border-[var(--tt-border-subtle)] shrink-0">
              <div>
                <span className="text-[10px] tracking-[0.25em] font-semibold text-[var(--tt-accent)] uppercase block mb-1">
                  Giver Validation &middot; Step 2 of 2
                </span>
                <h1
                  id="validate-tasks-title"
                  className="font-serif text-2xl font-light text-[var(--tt-text-strong)] tracking-tight"
                >
                  Validate Total Summary &amp; Assignees
                </h1>
              </div>
              <button
                type="button"
                disabled={confirmingBatch}
                onClick={() => setValidationOpen(false)}
                aria-label="Close validation modal"
                className="w-8 h-8 rounded-lg text-[var(--tt-text-muted)] hover:text-[var(--tt-text)] hover:bg-[var(--tt-surface)] flex items-center justify-center transition-colors cursor-pointer"
              >
                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>

            {/* Total Summary Banner */}
            <div className="px-6 py-3.5 bg-[var(--tt-surface)]/70 border-b border-[var(--tt-border-subtle)] space-y-2.5 shrink-0">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-medium text-[var(--tt-text-strong)]">
                  {draftPlan.overview}
                </p>
                {draftPlan.needsReviewCount > 0 && (
                  <Badge
                    status="pending"
                    label={`${draftPlan.needsReviewCount} ${draftPlan.needsReviewCount === 1 ? 'assignee' : 'assignees'} to verify`}
                  />
                )}
              </div>

              {draftPlan.breakdown.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  {draftPlan.breakdown.map((b) => (
                    <span
                      key={b.assignedTo ?? 'everyone'}
                      className="px-2.5 py-0.5 rounded-full text-[11px] font-medium bg-[var(--tt-card)] border border-[var(--tt-border-subtle)] text-[var(--tt-text)]"
                    >
                      {b.name}: <strong className="text-[var(--tt-text-strong)]">{b.count}</strong>
                    </span>
                  ))}
                </div>
              )}

              <details className="text-[11px] text-[var(--tt-text-muted)]">
                <summary className="cursor-pointer hover:text-[var(--tt-text)] font-medium">
                  View original brief ({draftPlan.sourceWordCount} words summarized into {draftPlan.totalTasks} tasks)
                </summary>
                <p className="mt-1.5 p-2.5 rounded-lg bg-[var(--tt-card)] border border-[var(--tt-border-subtle)] whitespace-pre-wrap text-[var(--tt-text)]">
                  {briefText}
                </p>
              </details>
            </div>

            {/* Editable Per-Task Validation Rows */}
            <div className="flex-1 overflow-y-auto px-6 py-4 space-y-3">
              {validationError && (
                <div role="alert" aria-live="assertive">
                  <Toast type="error" message={validationError} />
                </div>
              )}

              {draftPlan.items.map((item, idx) => {
                const isBlankTitle = validationSubmitted && item.included && !item.title.trim();
                const titleId = `draft-title-${item.localId}`;
                const assigneeId = `draft-assignee-${item.localId}`;
                const dateId = `draft-date-${item.localId}`;
                const includeId = `draft-include-${item.localId}`;

                return (
                  <div
                    key={item.localId}
                    className={`p-3.5 rounded-xl border transition-all space-y-3 ${
                      item.included
                        ? isBlankTitle
                          ? 'bg-[var(--tt-surface)] border-[var(--tt-accent)]'
                          : 'bg-[var(--tt-surface)]/50 border-[var(--tt-border-subtle)]'
                        : 'bg-[var(--tt-bg)]/40 border-[var(--tt-border-subtle)] opacity-60'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label
                        htmlFor={includeId}
                        className="inline-flex items-center gap-2 text-xs font-semibold text-[var(--tt-text-strong)] cursor-pointer select-none"
                      >
                        <input
                          id={includeId}
                          type="checkbox"
                          checked={item.included}
                          onChange={(e) =>
                            updateDraftItem(item.localId, { included: e.target.checked })
                          }
                          className="w-4 h-4 rounded border-[var(--tt-border)] accent-[var(--tt-accent)]"
                        />
                        <span>Task #{idx + 1}</span>
                      </label>

                      <Badge
                        status={
                          item.matchConfidence === 'matched'
                            ? 'approved'
                            : item.matchConfidence === 'needs_review'
                              ? 'pending'
                              : 'teammate'
                        }
                        label={
                          item.matchConfidence === 'matched'
                            ? `Matched: ${item.assignedLabel}`
                            : item.matchConfidence === 'needs_review'
                              ? 'Confirm assignee'
                              : `Default: ${item.assignedLabel}`
                        }
                      />
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                      <div className="sm:col-span-6">
                        <label
                          htmlFor={titleId}
                          className="block text-[11px] font-medium text-[var(--tt-text-muted)] mb-1"
                        >
                          Summarized Task Title
                        </label>
                        <input
                          id={titleId}
                          data-draft-title={item.localId}
                          type="text"
                          value={item.title}
                          aria-invalid={isBlankTitle ? 'true' : undefined}
                          onChange={(e) =>
                            updateDraftItem(item.localId, { title: e.target.value })
                          }
                          placeholder="Enter concise task summary"
                          className="w-full min-h-[40px] rounded-lg border border-[var(--tt-border)] bg-[var(--tt-card)] px-3 py-1.5 text-xs text-[var(--tt-text)] focus:border-[var(--tt-accent)] focus:ring-1 focus:ring-[var(--tt-accent)] focus:outline-none"
                        />
                      </div>

                      <div className="sm:col-span-3">
                        <label
                          htmlFor={assigneeId}
                          className="block text-[11px] font-medium text-[var(--tt-text-muted)] mb-1"
                        >
                          Assign To
                        </label>
                        <select
                          id={assigneeId}
                          value={item.assignedTo ?? ''}
                          onChange={(e) =>
                            updateDraftItem(item.localId, {
                              assignedTo: e.target.value || null,
                            })
                          }
                          className="w-full min-h-[40px] rounded-lg border border-[var(--tt-border)] bg-[var(--tt-card)] px-2.5 py-1.5 text-xs text-[var(--tt-text)] focus:border-[var(--tt-accent)] focus:ring-1 focus:ring-[var(--tt-accent)] focus:outline-none"
                        >
                          <option value="">Everyone</option>
                          {members.map((m) => (
                            <option key={m.id} value={m.id}>
                              {m.name || m.email || 'Member'}
                              {m.id === profile?.id ? ' (You)' : ''}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="sm:col-span-3">
                        <label
                          htmlFor={dateId}
                          className="block text-[11px] font-medium text-[var(--tt-text-muted)] mb-1"
                        >
                          Date (IST)
                        </label>
                        <input
                          id={dateId}
                          type="date"
                          value={item.date}
                          onChange={(e) =>
                            updateDraftItem(item.localId, { date: e.target.value })
                          }
                          className="w-full min-h-[40px] rounded-lg border border-[var(--tt-border)] bg-[var(--tt-card)] px-2.5 py-1.5 text-xs text-[var(--tt-text)] focus:border-[var(--tt-accent)] focus:ring-1 focus:ring-[var(--tt-accent)] focus:outline-none"
                        />
                      </div>
                    </div>

                    {item.sourceText && item.sourceText !== item.title && (
                      <p className="text-[11px] text-[var(--tt-text-muted)] truncate">
                        Source: &ldquo;{item.sourceText}&rdquo;
                      </p>
                    )}
                  </div>
                );
              })}

              <button
                type="button"
                onClick={addManualDraftRow}
                className="text-xs font-medium text-[var(--tt-accent)] hover:underline cursor-pointer"
              >
                + Add another task row
              </button>
            </div>

            {/* Footer Actions */}
            <div className="px-6 py-4 border-t border-[var(--tt-border-subtle)] bg-[var(--tt-card)] flex flex-wrap items-center justify-between gap-3 shrink-0">
              <p className="text-[11px] text-[var(--tt-text-muted)]">
                Nothing is assigned until you confirm below.
              </p>
              <div className="flex items-center gap-2.5 ml-auto">
                <Button
                  type="button"
                  variant="secondary"
                  disabled={confirmingBatch}
                  onClick={() => setValidationOpen(false)}
                >
                  Edit Brief
                </Button>
                <Button
                  type="submit"
                  variant="primary"
                  loading={confirmingBatch}
                  disabled={confirmingBatch}
                >
                  Confirm &amp; Assign {draftPlan.totalTasks}{' '}
                  {draftPlan.totalTasks === 1 ? 'Task' : 'Tasks'}
                </Button>
              </div>
            </div>
          </form>
        )}
      </dialog>
    </DashboardShell>
  );
}

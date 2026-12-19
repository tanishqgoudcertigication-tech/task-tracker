import { NextResponse } from 'next/server';
import { getSupabaseAdmin, verifyAuthenticatedUser } from '@/lib/supabase-admin';
import { isSafeProofPath } from '@/lib/photos';
import {
  deleteTaskMetadata,
  getSignedUrlsCached,
  readTaskMetadataMap,
  writeTaskMetadata,
} from '@/lib/task-meta-server';
import { consumeRateLimit } from '@/lib/security';
import { getTodayIST } from '@/lib/date';
import {
  computeTaskProgress,
  summarizeTaskProgress,
} from '@/lib/task-progress';
import type { Profile, Submission } from '@/lib/supabase';

const PROOFS_BUCKET = 'proofs';

function isValidIsoDate(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value);
}

async function signPhotoPathList(
  supabaseAdmin: ReturnType<typeof getSupabaseAdmin>,
  paths: string[]
): Promise<Record<string, string>> {
  if (paths.length === 0) return {};
  if (paths.length === 1) {
    const singlePath = paths[0];
    const { data } = await supabaseAdmin.storage
      .from(PROOFS_BUCKET)
      .createSignedUrl(singlePath, 3600);
    return data?.signedUrl ? { [singlePath]: data.signedUrl } : {};
  }
  return getSignedUrlsCached(supabaseAdmin, paths);
}

/**
 * Generates count inclusive YYYY-MM-DD strings starting from startDate.
 */
function buildDailyDates(startDate: string, count: number): string[] {
  const [yStr, mStr, dStr] = startDate.split('-');
  const base = new Date(Date.UTC(parseInt(yStr, 10), parseInt(mStr, 10) - 1, parseInt(dStr, 10)));
  const safeCount = Math.min(Math.max(1, Math.floor(count)), 3650);
  const dates: string[] = [];

  for (let i = 0; i < safeCount; i++) {
    const cur = new Date(base.getTime() + i * 86400000);
    dates.push(cur.toISOString().slice(0, 10));
  }
  return dates;
}

/**
 * Fetches tasks (filtered by date, range, or IDs) enriched with assignment photos and assigner metadata.
 */
export async function GET(request: Request) {
  try {
    const { user, errorResponse } = await verifyAuthenticatedUser(request);
    if (errorResponse) return errorResponse;
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const url = new URL(request.url);
    const startDate = url.searchParams.get('startDate');
    const endDate = url.searchParams.get('endDate');
    const exactDate = url.searchParams.get('date');
    const idsParam = url.searchParams.get('ids');
    const includeProgress = url.searchParams.get('includeProgress') === '1';

    const supabaseAdmin = getSupabaseAdmin();
    let query = supabaseAdmin
      .from('tasks')
      .select('id, date, title, assigned_to')
      .order('date', { ascending: true });

    if (exactDate && isValidIsoDate(exactDate)) {
      query = query.eq('date', exactDate);
    } else if (startDate && endDate && isValidIsoDate(startDate) && isValidIsoDate(endDate)) {
      query = query.gte('date', startDate).lte('date', endDate);
    } else if (idsParam) {
      const ids = idsParam
        .split(',')
        .map((id) => id.trim())
        .filter(Boolean)
        .slice(0, 200);
      if (ids.length > 0) {
        query = query.in('id', ids);
      }
    }

    const { data: rows, error } = await query;
    if (error) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }

    const tasks = rows || [];
    const taskIds = tasks.map((t) => String(t.id));

    if (!includeProgress || tasks.length === 0) {
      const metaMap = await readTaskMetadataMap(supabaseAdmin, taskIds);

      const photoPaths = Array.from(
        new Set(
          Object.values(metaMap).flatMap((m) => {
            const all = [
              ...(Array.isArray(m.photoPaths) ? m.photoPaths : []),
              ...(m.photoPath ? [m.photoPath] : []),
            ];
            return all.filter((p): p is string => typeof p === 'string' && isSafeProofPath(p));
          })
        )
      );

      const signedUrls = await getSignedUrlsCached(supabaseAdmin, photoPaths);

      const enriched = tasks.map((task) => {
        const meta = metaMap[String(task.id)];
        const paths = Array.from(
          new Set([
            ...(Array.isArray(meta?.photoPaths) ? meta.photoPaths : []),
            ...(meta?.photoPath ? [meta.photoPath] : []),
          ].filter((p): p is string => typeof p === 'string' && isSafeProofPath(p)))
        );
        const primaryPath = paths[0] ?? null;
        const urls = paths.map((p) => signedUrls[p]).filter(Boolean);
        return {
          ...task,
          photo_path: primaryPath,
          photo_url: primaryPath ? signedUrls[primaryPath] ?? null : null,
          photo_paths: paths.length > 0 ? paths : null,
          photo_urls: urls.length > 0 ? urls : null,
          assigned_by: meta?.assignedBy ?? null,
          assigned_by_name: meta?.assignedByName ?? null,
        };
      });

      if (includeProgress) {
        return NextResponse.json({
          tasks: [],
          summary: summarizeTaskProgress([]),
        });
      }

      return NextResponse.json({ tasks: enriched });
    }

    // Progress mode: fetch task metadata, profiles, and matching-date submissions in parallel
    const dates = tasks.map((t) => t.date).sort();
    const minDate = dates[0];
    const maxDate = dates[dates.length - 1];

    const [metaMap, profilesRes, subsRes] = await Promise.all([
      readTaskMetadataMap(supabaseAdmin, taskIds),
      supabaseAdmin
        .from('profiles')
        .select('id, name, role, email')
        .order('name', { ascending: true }),
      supabaseAdmin
        .from('submissions')
        .select('id, user_id, date, photo_path, status, task_status')
        .gte('date', minDate)
        .lte('date', maxDate),
    ]);

    const members = (profilesRes.data || []) as Profile[];
    const membersById: Record<string, Profile> = {};
    for (const m of members) membersById[m.id] = m;
    const teammates = members.filter((m) => m.role === 'teammate');

    const submissions = (subsRes.data || []) as Submission[];
    const submissionsMap: Record<string, Submission> = {};
    for (const s of submissions) {
      submissionsMap[`${s.user_id}_${s.date}`] = s;
    }

    const allPhotoPaths = new Set<string>();
    for (const meta of Object.values(metaMap)) {
      if (meta.photoPath && isSafeProofPath(meta.photoPath)) {
        allPhotoPaths.add(meta.photoPath);
      }
      if (Array.isArray(meta.photoPaths)) {
        for (const p of meta.photoPaths) {
          if (isSafeProofPath(p)) allPhotoPaths.add(p);
        }
      }
    }
    for (const s of submissions) {
      if (s.photo_path && isSafeProofPath(s.photo_path)) {
        allPhotoPaths.add(s.photo_path);
      }
      if (Array.isArray(s.task_status)) {
        for (const item of s.task_status) {
          if (item.photo_path && isSafeProofPath(item.photo_path)) {
            allPhotoPaths.add(item.photo_path);
          }
          if (Array.isArray(item.photo_paths)) {
            for (const p of item.photo_paths) {
              if (isSafeProofPath(p)) allPhotoPaths.add(p);
            }
          }
        }
      }
    }

    const signedUrls = await getSignedUrlsCached(
      supabaseAdmin,
      Array.from(allPhotoPaths)
    );

    const todayDate = getTodayIST();
    const enrichedWithProgress = tasks.map((task) => {
      const meta = metaMap[String(task.id)];
      const paths = Array.from(
        new Set([
          ...(Array.isArray(meta?.photoPaths) ? meta.photoPaths : []),
          ...(meta?.photoPath ? [meta.photoPath] : []),
        ].filter((p): p is string => typeof p === 'string' && isSafeProofPath(p)))
      );
      const primaryPath = paths[0] ?? null;
      const urls = paths.map((p) => signedUrls[p]).filter(Boolean);
      const baseTask = {
        ...task,
        photo_path: primaryPath,
        photo_url: primaryPath ? signedUrls[primaryPath] ?? null : null,
        photo_paths: paths.length > 0 ? paths : null,
        photo_urls: urls.length > 0 ? urls : null,
        assigned_by: meta?.assignedBy ?? null,
        assigned_by_name: meta?.assignedByName ?? null,
      };
      return computeTaskProgress({
        task: baseTask,
        todayDate,
        membersById,
        teammates,
        submissionsMap,
        signedUrls,
      });
    });

    return NextResponse.json({
      tasks: enrichedWithProgress,
      summary: summarizeTaskProgress(enrichedWithProgress),
    });
  } catch (err: unknown) {
    console.error('Unexpected error fetching tasks:', err);
    const message = err instanceof Error ? err.message : 'Internal server error';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

/**
 * Allows ANY authenticated user to create and assign tasks to anyone (or Everyone),
 * optionally repeating daily through year-end and attaching a reference photo.
 */
export async function POST(request: Request) {
  try {
    const { user, profile, errorResponse } = await verifyAuthenticatedUser(request);
    if (errorResponse) return errorResponse;
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const limit = consumeRateLimit(`tasks:write:${user.id}`, 60, 5 * 60_000);
    if (!limit.allowed) {
      return NextResponse.json(
        { error: 'Too many task updates. Please wait a moment and try again.' },
        { status: 429, headers: { 'Retry-After': String(limit.retryAfterSeconds) } }
      );
    }

    const body = await request.json().catch(() => null);
    if (!body || typeof body !== 'object') {
      return NextResponse.json({ error: 'Invalid request payload.' }, { status: 400 });
    }

    const title = typeof body.title === 'string' ? body.title.trim() : '';
    const date = typeof body.date === 'string' ? body.date.trim() : '';
    const rawAssigned =
      body.assignedTo !== undefined ? body.assignedTo : body.assigned_to;
    const assignedTo =
      typeof rawAssigned === 'string' && rawAssigned.trim() !== ''
        ? rawAssigned.trim()
        : null;
    const repeatDaily = Boolean(body.repeatDaily);
    const repeatDays = Number(body.repeatDays) || 365;
    const rawPhotoPath =
      typeof body.photoPath === 'string' && body.photoPath.trim() !== ''
        ? body.photoPath.trim()
        : null;
    const rawPhotoPathsInput = Array.isArray(body.photoPaths)
      ? body.photoPaths
          .filter((p: unknown): p is string => typeof p === 'string' && p.trim() !== '')
          .map((p: string) => p.trim())
          .slice(0, 10)
      : [];
    const normalizedPhotoPaths = Array.from(
      new Set([...(rawPhotoPath ? [rawPhotoPath] : []), ...rawPhotoPathsInput])
    );
    const primaryPhotoPath = normalizedPhotoPaths[0] ?? null;

    // Optional batch import (CSV rows for admins, OR giver-validated summarized batch for any user)
    if (Array.isArray(body.tasks)) {
      const isCsvSource = body.source === 'csv';
      const confirmedByGiver = body.confirmedByGiver === true;
      const isAdmin = profile?.role === 'admin';

      if (isCsvSource && !isAdmin) {
        return NextResponse.json({ error: 'Only admins can bulk import CSV tasks.' }, { status: 403 });
      }
      if (!isAdmin && !confirmedByGiver) {
        return NextResponse.json(
          { error: 'Please validate and confirm the summarized tasks before assigning.' },
          { status: 400 }
        );
      }
      if (!isAdmin && body.tasks.length > 50) {
        return NextResponse.json(
          { error: 'Teammates can assign up to 50 validated tasks per batch.' },
          { status: 400 }
        );
      }
      if (normalizedPhotoPaths.some((p) => !isSafeProofPath(p))) {
        return NextResponse.json({ error: 'Invalid photo storage path.' }, { status: 400 });
      }

      const batchRows: Array<{ date: string; title: string; assigned_to: string | null }> = [];
      for (const item of body.tasks) {
        const d = typeof item?.date === 'string' ? item.date.trim() : '';
        const t = typeof item?.title === 'string' ? item.title.trim() : '';
        const a = typeof item?.assigned_to === 'string' && item.assigned_to.trim() !== ''
          ? item.assigned_to.trim()
          : null;
        if (!isValidIsoDate(d) || !t) {
          return NextResponse.json({ error: 'Each task requires a valid YYYY-MM-DD date and title.' }, { status: 400 });
        }
        batchRows.push({ date: d, title: t, assigned_to: a });
      }
      if (batchRows.length === 0) {
        return NextResponse.json({ error: 'No tasks provided.' }, { status: 400 });
      }

      const supabaseAdmin = getSupabaseAdmin();

      // Verify any targeted assignees exist when assigning a giver-validated batch
      if (!isCsvSource) {
        const uniqueAssignees = Array.from(
          new Set(batchRows.map((r) => r.assigned_to).filter((v): v is string => Boolean(v)))
        );
        for (const assigneeId of uniqueAssignees) {
          const { data: assignee, error: assigneeError } = await supabaseAdmin
            .from('profiles')
            .select('id')
            .eq('id', assigneeId)
            .single();
          if (assigneeError || !assignee) {
            return NextResponse.json({ error: 'One or more selected assignees do not exist.' }, { status: 400 });
          }
        }
      }

      const insertedAll: Array<{ id: string; date: string; title: string; assigned_to: string | null }> = [];
      for (let i = 0; i < batchRows.length; i += 500) {
        const slice = batchRows.slice(i, i + 500);
        const { data: rows, error } = await supabaseAdmin
          .from('tasks')
          .insert(slice)
          .select('id, date, title, assigned_to');
        if (error) {
          return NextResponse.json({ error: error.message }, { status: 400 });
        }
        if (rows) insertedAll.push(...rows);
      }

      const assignerName = profile?.name || user.email || null;
      await writeTaskMetadata(
        supabaseAdmin,
        insertedAll.map((r) => r.id),
        {
          photoPath: primaryPhotoPath,
          photoPaths: normalizedPhotoPaths.length > 0 ? normalizedPhotoPaths : null,
          assignedBy: user.id,
          assignedByName: assignerName,
        }
      );

      const batchSignedUrls = await signPhotoPathList(supabaseAdmin, normalizedPhotoPaths);
      const primarySignedUrl = primaryPhotoPath
        ? batchSignedUrls[primaryPhotoPath] ?? null
        : null;
      const batchUrlList = normalizedPhotoPaths
        .map((p) => batchSignedUrls[p])
        .filter(Boolean);

      const enrichedBatch = insertedAll.map((t) => ({
        ...t,
        photo_path: primaryPhotoPath,
        photo_url: primarySignedUrl,
        photo_paths: normalizedPhotoPaths.length > 0 ? normalizedPhotoPaths : null,
        photo_urls: batchUrlList.length > 0 ? batchUrlList : null,
        assigned_by: user.id,
        assigned_by_name: assignerName,
      }));

      return NextResponse.json(
        { tasks: enrichedBatch, count: enrichedBatch.length },
        { status: 201 }
      );
    }

    if (!title) {
      return NextResponse.json({ error: 'Task title is required.' }, { status: 400 });
    }
    if (!isValidIsoDate(date)) {
      return NextResponse.json({ error: 'Valid YYYY-MM-DD task date is required.' }, { status: 400 });
    }
    if (normalizedPhotoPaths.some((p) => !isSafeProofPath(p))) {
      return NextResponse.json({ error: 'Invalid photo storage path.' }, { status: 400 });
    }

    const supabaseAdmin = getSupabaseAdmin();

    // Ensure assignee exists if targeted at a specific user
    if (assignedTo) {
      const { data: assignee, error: assigneeError } = await supabaseAdmin
        .from('profiles')
        .select('id')
        .eq('id', assignedTo)
        .single();
      if (assigneeError || !assignee) {
        return NextResponse.json({ error: 'Selected assignee does not exist.' }, { status: 400 });
      }
    }

    const datesToCreate = repeatDaily ? buildDailyDates(date, repeatDays) : [date];
    const rowsToInsert = datesToCreate.map((d) => ({
      date: d,
      title,
      assigned_to: assignedTo,
    }));

    const { data: insertedRows, error: insertError } = await supabaseAdmin
      .from('tasks')
      .insert(rowsToInsert)
      .select('id, date, title, assigned_to');

    if (insertError) {
      return NextResponse.json({ error: insertError.message }, { status: 400 });
    }

    const created = insertedRows || [];
    const assignerName = profile?.name || user.email || null;

    await writeTaskMetadata(
      supabaseAdmin,
      created.map((t) => t.id),
      {
        photoPath: primaryPhotoPath,
        photoPaths: normalizedPhotoPaths.length > 0 ? normalizedPhotoPaths : null,
        assignedBy: user.id,
        assignedByName: assignerName,
      }
    );

    const createdSignedUrls = await signPhotoPathList(supabaseAdmin, normalizedPhotoPaths);
    const signedUrl = primaryPhotoPath ? createdSignedUrls[primaryPhotoPath] ?? null : null;
    const createdUrlList = normalizedPhotoPaths
      .map((p) => createdSignedUrls[p])
      .filter(Boolean);

    const enriched = created.map((t) => ({
      ...t,
      photo_path: primaryPhotoPath,
      photo_url: signedUrl,
      photo_paths: normalizedPhotoPaths.length > 0 ? normalizedPhotoPaths : null,
      photo_urls: createdUrlList.length > 0 ? createdUrlList : null,
      assigned_by: user.id,
      assigned_by_name: assignerName,
    }));

    return NextResponse.json(
      { tasks: enriched, count: enriched.length },
      { status: 201 }
    );
  } catch (err: unknown) {
    console.error('Unexpected error creating task:', err);
    const message = err instanceof Error ? err.message : 'Internal server error';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

/**
 * Allows admins or the user who assigned a task to delete it.
 */
export async function DELETE(request: Request) {
  try {
    const { user, profile, errorResponse } = await verifyAuthenticatedUser(request);
    if (errorResponse) return errorResponse;
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const limit = consumeRateLimit(`tasks:write:${user.id}`, 60, 5 * 60_000);
    if (!limit.allowed) {
      return NextResponse.json(
        { error: 'Too many task updates. Please wait a moment and try again.' },
        { status: 429, headers: { 'Retry-After': String(limit.retryAfterSeconds) } }
      );
    }

    const url = new URL(request.url);
    const queryId = url.searchParams.get('id');
    const body = queryId ? null : await request.json().catch(() => null);
    const taskId = (queryId || body?.id || '').trim();

    if (!taskId) {
      return NextResponse.json({ error: 'Task id is required.' }, { status: 400 });
    }

    const supabaseAdmin = getSupabaseAdmin();
    let metaMap = await readTaskMetadataMap(supabaseAdmin, [taskId]);
    let meta = metaMap[taskId];

    // If not found in cache, refresh metadata once before rejecting creator deletion
    if (!meta && profile?.role !== 'admin') {
      const { invalidateTaskMetadataCache } = await import('@/lib/task-meta-server');
      invalidateTaskMetadataCache();
      metaMap = await readTaskMetadataMap(supabaseAdmin, [taskId]);
      meta = metaMap[taskId];
    }

    const isAdmin = profile?.role === 'admin';
    const isCreator = meta?.assignedBy === user.id;

    if (!isAdmin && !isCreator) {
      return NextResponse.json(
        { error: 'Only admins or the task assigner can delete this task.' },
        { status: 403 }
      );
    }

    // Best-effort lookup of task date so orphaned submissions can be cleaned up after deletion
    let deletedDate: string | undefined;
    try {
      const { data: taskRow } = await supabaseAdmin
        .from('tasks')
        .select('id, date')
        .eq('id', taskId)
        .single();
      if (taskRow && typeof taskRow.date === 'string') {
        deletedDate = taskRow.date;
      }
    } catch {
      // Ignore if lookup is unavailable in minimal environments
    }

    const { error: deleteError } = await supabaseAdmin
      .from('tasks')
      .delete()
      .eq('id', taskId);

    if (deleteError) {
      return NextResponse.json({ error: deleteError.message }, { status: 400 });
    }

    await deleteTaskMetadata(supabaseAdmin, taskId);

    // Clean up orphaned task_status entries and empty non-approved submissions for this date
    if (deletedDate) {
      try {
        const { data: dateSubs } = await supabaseAdmin
          .from('submissions')
          .select('id, status, task_status')
          .eq('date', deletedDate);

        for (const sub of dateSubs || []) {
          if (sub.status === 'approved' || !Array.isArray(sub.task_status)) continue;
          const remaining = sub.task_status.filter(
            (item: { task_id?: string | number }) => String(item?.task_id) !== String(taskId)
          );
          if (remaining.length === sub.task_status.length) continue;

          if (remaining.length === 0) {
            await supabaseAdmin.from('submissions').delete().eq('id', sub.id);
          } else {
            await supabaseAdmin
              .from('submissions')
              .update({ task_status: remaining })
              .eq('id', sub.id);
          }
        }
      } catch (cleanupErr) {
        console.error('Non-fatal error cleaning up orphaned submissions:', cleanupErr);
      }
    }

    return NextResponse.json({ success: true });
  } catch (err: unknown) {
    console.error('Unexpected error deleting task:', err);
    const message = err instanceof Error ? err.message : 'Internal server error';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

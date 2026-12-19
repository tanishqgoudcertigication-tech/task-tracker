import type { SupabaseClient } from '@supabase/supabase-js';
import { generateSecureId } from './security';

export interface TaskMetaRecord {
  photoPath?: string | null;
  photoPaths?: string[] | null;
  assignedBy?: string | null;
  assignedByName?: string | null;
}

interface BatchTaskMetaRecord extends TaskMetaRecord {
  taskIds: string[];
}

const PROOFS_BUCKET = 'proofs';
const TASK_META_PREFIX = 'task-meta';
const SERVER_META_CACHE_TTL_MS = 60_000;
const SIGNED_URL_CACHE_TTL_MS = 25 * 60_000;

interface MetaDirectorySnapshot {
  singleFileIds: Set<string>;
  batchFiles: string[];
  expiresAt: number;
}

let directorySnapshot: MetaDirectorySnapshot | null = null;
let inFlightListPromise: Promise<MetaDirectorySnapshot | null> | null = null;
const loadedBatchFiles = new Set<string>();
const batchMetaByTaskId = new Map<string, TaskMetaRecord>();
const singleMetaByTaskId = new Map<string, { meta: TaskMetaRecord | null; expiresAt: number }>();
const signedUrlCache = new Map<string, { url: string; expiresAt: number }>();

function isTestEnv(): boolean {
  return Boolean(process.env.VITEST);
}

/**
 * Clears the server-side metadata cache after writes or deletes.
 */
export function invalidateTaskMetadataCache(): void {
  directorySnapshot = null;
  inFlightListPromise = null;
  loadedBatchFiles.clear();
  batchMetaByTaskId.clear();
  singleMetaByTaskId.clear();
}

/**
 * Persists assignment metadata (reference photo path and assigner identity) in the
 * private proofs bucket without requiring extra columns on the tasks table.
 */
export async function writeTaskMetadata(
  supabaseAdmin: SupabaseClient,
  taskIds: Array<string | number>,
  meta: TaskMetaRecord
): Promise<void> {
  const normalizedIds = taskIds.map((id) => String(id)).filter(Boolean);
  if (normalizedIds.length === 0) return;

  const mergedPaths = Array.from(
    new Set([
      ...(Array.isArray(meta.photoPaths) ? meta.photoPaths.filter(Boolean) : []),
      ...(meta.photoPath ? [meta.photoPath] : []),
    ])
  );
  if (mergedPaths.length === 0 && !meta.assignedBy && !meta.assignedByName) return;

  invalidateTaskMetadataCache();

  const cleanMeta: TaskMetaRecord = {
    photoPath: mergedPaths[0] || null,
    photoPaths: mergedPaths.length > 0 ? mergedPaths : null,
    assignedBy: meta.assignedBy || null,
    assignedByName: meta.assignedByName || null,
  };

  if (normalizedIds.length === 1) {
    const filePath = `${TASK_META_PREFIX}/${normalizedIds[0]}.json`;
    const body = Buffer.from(JSON.stringify(cleanMeta), 'utf8');
    const { error } = await supabaseAdmin.storage
      .from(PROOFS_BUCKET)
      .upload(filePath, body, { contentType: 'application/json', upsert: true });

    if (error) {
      console.error('Failed to store single task metadata:', error.message);
    }
    return;
  }

  // Store one shared batch metadata object for recurring/multi-task inserts
  const batchPayload: BatchTaskMetaRecord = {
    taskIds: normalizedIds,
    ...cleanMeta,
  };
  const uniqueSuffix = `${Date.now()}-${generateSecureId(8)}`;
  const batchPath = `${TASK_META_PREFIX}/batch-${uniqueSuffix}.json`;
  const body = Buffer.from(JSON.stringify(batchPayload), 'utf8');
  const { error } = await supabaseAdmin.storage
    .from(PROOFS_BUCKET)
    .upload(batchPath, body, { contentType: 'application/json', upsert: true });

  if (error) {
    console.error('Failed to store batch task metadata:', error.message);
  }
}

async function loadMetaDirectorySnapshot(
  supabaseAdmin: SupabaseClient
): Promise<MetaDirectorySnapshot | null> {
  const now = Date.now();
  if (!isTestEnv() && directorySnapshot && now < directorySnapshot.expiresAt) {
    return directorySnapshot;
  }

  if (!isTestEnv() && inFlightListPromise) {
    return await inFlightListPromise;
  }

  const runList = async (): Promise<MetaDirectorySnapshot | null> => {
    const singleFileIds = new Set<string>();
    const batchFiles: string[] = [];
    const PAGE_SIZE = 1000;
    let offset = 0;

    while (true) {
      const { data: entries, error: listError } = await supabaseAdmin.storage
        .from(PROOFS_BUCKET)
        .list(TASK_META_PREFIX, { limit: PAGE_SIZE, offset });

      if (listError || !entries) {
        if (offset === 0) return null;
        break;
      }

      for (const entry of entries) {
        if (!entry.name.endsWith('.json')) continue;
        if (entry.name.startsWith('batch-')) {
          batchFiles.push(entry.name);
        } else {
          singleFileIds.add(entry.name.slice(0, -'.json'.length));
        }
      }

      if (entries.length < PAGE_SIZE) break;
      offset += PAGE_SIZE;
    }

    const snapshot: MetaDirectorySnapshot = {
      singleFileIds,
      batchFiles,
      expiresAt: Date.now() + SERVER_META_CACHE_TTL_MS,
    };
    if (!isTestEnv()) {
      directorySnapshot = snapshot;
    }
    return snapshot;
  };

  if (isTestEnv()) {
    return await runList();
  }

  inFlightListPromise = runList().finally(() => {
    inFlightListPromise = null;
  });
  return await inFlightListPromise;
}

/**
 * Reads task assignment metadata for the requested task IDs from the private proofs bucket,
 * fetching only uncached batch metadata and the specific single-task files needed.
 */
export async function readTaskMetadataMap(
  supabaseAdmin: SupabaseClient,
  taskIds: Array<string | number>
): Promise<Record<string, TaskMetaRecord>> {
  const result: Record<string, TaskMetaRecord> = {};
  if (taskIds.length === 0) return result;

  const normalizedRequested = Array.from(new Set(taskIds.map((id) => String(id))));
  const targetSet = new Set(normalizedRequested);
  const useCache = !isTestEnv();
  const now = Date.now();

  if (useCache && directorySnapshot && now < directorySnapshot.expiresAt) {
    let allResolved = true;
    for (const tid of normalizedRequested) {
      const singleEntry = singleMetaByTaskId.get(tid);
      if (singleEntry && now < singleEntry.expiresAt && singleEntry.meta) {
        result[tid] = singleEntry.meta;
        continue;
      }
      const batchEntry = batchMetaByTaskId.get(tid);
      if (batchEntry) {
        result[tid] = batchEntry;
        continue;
      }
      if (!directorySnapshot.singleFileIds.has(tid)) {
        continue;
      }
      allResolved = false;
      break;
    }
    const hasUncachedBatch = directorySnapshot.batchFiles.some((f) => !loadedBatchFiles.has(f));
    if (allResolved && !hasUncachedBatch) {
      return result;
    }
  }

  const snapshot = await loadMetaDirectorySnapshot(supabaseAdmin);
  if (!snapshot) {
    return result;
  }

  const filesToRead: string[] = [];
  for (const batchFile of snapshot.batchFiles) {
    if (!useCache || !loadedBatchFiles.has(batchFile)) {
      filesToRead.push(batchFile);
    }
  }
  for (const tid of normalizedRequested) {
    if (!snapshot.singleFileIds.has(tid)) {
      if (useCache) {
        singleMetaByTaskId.set(tid, {
          meta: null,
          expiresAt: Date.now() + SERVER_META_CACHE_TTL_MS,
        });
      }
      continue;
    }
    const cachedSingle = useCache ? singleMetaByTaskId.get(tid) : undefined;
    if (!cachedSingle || now >= cachedSingle.expiresAt) {
      filesToRead.push(`${tid}.json`);
    }
  }

  // Download only needed metadata files in bounded parallel chunks
  const CHUNK_SIZE = 15;
  for (let i = 0; i < filesToRead.length; i += CHUNK_SIZE) {
    const chunk = filesToRead.slice(i, i + CHUNK_SIZE);
    await Promise.all(
      chunk.map(async (fileName) => {
        try {
          const { data, error } = await supabaseAdmin.storage
            .from(PROOFS_BUCKET)
            .download(`${TASK_META_PREFIX}/${fileName}`);
          if (error || !data) return;
          const text = await data.text();
          const parsed = JSON.parse(text) as TaskMetaRecord & { taskIds?: string[] };

          const resolvedPaths = Array.from(
            new Set([
              ...(Array.isArray(parsed.photoPaths)
                ? parsed.photoPaths.filter(Boolean)
                : []),
              ...(parsed.photoPath ? [parsed.photoPath] : []),
            ])
          );

          const metaRec: TaskMetaRecord = {
            photoPath: resolvedPaths[0] || null,
            photoPaths: resolvedPaths.length > 0 ? resolvedPaths : null,
            assignedBy: parsed.assignedBy || null,
            assignedByName: parsed.assignedByName || null,
          };

          if (fileName.startsWith('batch-') && Array.isArray(parsed.taskIds)) {
            if (useCache) loadedBatchFiles.add(fileName);
            for (const rawTid of parsed.taskIds) {
              const tid = String(rawTid);
              if (useCache) batchMetaByTaskId.set(tid, metaRec);
              if (targetSet.has(tid)) {
                result[tid] = metaRec;
              }
            }
          } else {
            const tid = fileName.slice(0, -'.json'.length);
            if (useCache) {
              singleMetaByTaskId.set(tid, {
                meta: metaRec,
                expiresAt: Date.now() + SERVER_META_CACHE_TTL_MS,
              });
            }
            if (targetSet.has(tid)) {
              result[tid] = metaRec;
            }
          }
        } catch {
          // Ignore malformed individual metadata file so task list never breaks
        }
      })
    );
  }

  // Fill any remaining cached hits for requested IDs
  if (useCache) {
    const finishNow = Date.now();
    for (const tid of normalizedRequested) {
      if (result[tid]) continue;
      const cachedSingle = singleMetaByTaskId.get(tid);
      if (cachedSingle && finishNow < cachedSingle.expiresAt && cachedSingle.meta) {
        result[tid] = cachedSingle.meta;
        continue;
      }
      const batchMeta = batchMetaByTaskId.get(tid);
      if (batchMeta) {
        result[tid] = batchMeta;
      }
    }
  }

  return result;
}

/**
 * Deletes single-task metadata when a task is removed (if present).
 */
export async function deleteTaskMetadata(
  supabaseAdmin: SupabaseClient,
  taskId: string
): Promise<void> {
  if (!taskId) return;
  invalidateTaskMetadataCache();
  await supabaseAdmin.storage
    .from(PROOFS_BUCKET)
    .remove([`${TASK_META_PREFIX}/${taskId}.json`]);
}

/**
 * Resolves 1-hour Supabase Storage signed URLs using a 15-minute server cache
 * to avoid redundant round-trips when switching between views.
 */
export async function getSignedUrlsCached(
  supabaseAdmin: SupabaseClient,
  paths: string[]
): Promise<Record<string, string>> {
  const uniquePaths = Array.from(new Set(paths.filter(Boolean))).slice(0, 200);
  const result: Record<string, string> = {};
  if (uniquePaths.length === 0) return result;

  const useCache = !isTestEnv();
  const missing: string[] = [];
  const now = Date.now();

  for (const path of uniquePaths) {
    if (useCache) {
      const entry = signedUrlCache.get(path);
      if (entry && now < entry.expiresAt) {
        result[path] = entry.url;
        continue;
      }
      signedUrlCache.delete(path);
    }
    missing.push(path);
  }

  if (missing.length > 0) {
    const { data: signedData, error } = await supabaseAdmin.storage
      .from(PROOFS_BUCKET)
      .createSignedUrls(missing, 3600);
    if (error) {
      throw new Error(error.message);
    }
    for (const item of signedData || []) {
      if (item.path && item.signedUrl && !item.error) {
        result[item.path] = item.signedUrl;
        if (useCache) {
          if (signedUrlCache.size >= 1000) {
            const oldest = signedUrlCache.keys().next().value;
            if (oldest) signedUrlCache.delete(oldest);
          }
          signedUrlCache.set(item.path, {
            url: item.signedUrl,
            expiresAt: now + SIGNED_URL_CACHE_TTL_MS,
          });
        }
      }
    }
  }

  return result;
}

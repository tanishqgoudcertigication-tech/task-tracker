import type { SupabaseClient } from '@supabase/supabase-js';
import { generateSecureId } from './security';

export interface TaskMetaRecord {
  photoPath?: string | null;
  assignedBy?: string | null;
  assignedByName?: string | null;
}

interface BatchTaskMetaRecord extends TaskMetaRecord {
  taskIds: string[];
}

const PROOFS_BUCKET = 'proofs';
const TASK_META_PREFIX = 'task-meta';
const SERVER_META_CACHE_TTL_MS = 15_000;
const SIGNED_URL_CACHE_TTL_MS = 15 * 60_000;

interface ServerMetaCache {
  allMeta: Record<string, TaskMetaRecord>;
  expiresAt: number;
}

let serverMetaCache: ServerMetaCache | null = null;
const signedUrlCache = new Map<string, { url: string; expiresAt: number }>();

function isTestEnv(): boolean {
  return Boolean(process.env.VITEST);
}

/**
 * Clears the server-side metadata cache after writes or deletes.
 */
export function invalidateTaskMetadataCache(): void {
  serverMetaCache = null;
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
  if (!meta.photoPath && !meta.assignedBy && !meta.assignedByName) return;

  invalidateTaskMetadataCache();

  const cleanMeta: TaskMetaRecord = {
    photoPath: meta.photoPath || null,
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

/**
 * Reads task assignment metadata for the requested task IDs from the private proofs bucket.
 */
export async function readTaskMetadataMap(
  supabaseAdmin: SupabaseClient,
  taskIds: Array<string | number>
): Promise<Record<string, TaskMetaRecord>> {
  const result: Record<string, TaskMetaRecord> = {};
  if (taskIds.length === 0) return result;

  const normalizedRequested = taskIds.map((id) => String(id));
  const targetSet = new Set(normalizedRequested);

  if (!isTestEnv() && serverMetaCache && Date.now() < serverMetaCache.expiresAt) {
    for (const id of normalizedRequested) {
      if (serverMetaCache.allMeta[id]) {
        result[id] = serverMetaCache.allMeta[id];
      }
    }
    return result;
  }

  const { data: entries, error: listError } = await supabaseAdmin.storage
    .from(PROOFS_BUCKET)
    .list(TASK_META_PREFIX, { limit: 1000 });

  if (listError || !entries || entries.length === 0) {
    return result;
  }

  const cacheAll = !isTestEnv();
  const fullMap: Record<string, TaskMetaRecord> = {};
  const filesToRead: string[] = [];
  for (const entry of entries) {
    if (!entry.name.endsWith('.json')) continue;
    if (cacheAll || entry.name.startsWith('batch-')) {
      filesToRead.push(entry.name);
      continue;
    }
    const id = entry.name.slice(0, -'.json'.length);
    if (targetSet.has(id)) {
      filesToRead.push(entry.name);
    }
  }

  if (filesToRead.length === 0) {
    if (cacheAll) {
      serverMetaCache = { allMeta: {}, expiresAt: Date.now() + SERVER_META_CACHE_TTL_MS };
    }
    return result;
  }

  // Download metadata files in bounded parallel chunks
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

          if (fileName.startsWith('batch-') && Array.isArray(parsed.taskIds)) {
            for (const rawTid of parsed.taskIds) {
              const tid = String(rawTid);
              const metaRec: TaskMetaRecord = {
                photoPath: parsed.photoPath || null,
                assignedBy: parsed.assignedBy || null,
                assignedByName: parsed.assignedByName || null,
              };
              fullMap[tid] = metaRec;
              if (targetSet.has(tid)) {
                result[tid] = metaRec;
              }
            }
          } else {
            const tid = fileName.slice(0, -'.json'.length);
            const metaRec: TaskMetaRecord = {
              photoPath: parsed.photoPath || null,
              assignedBy: parsed.assignedBy || null,
              assignedByName: parsed.assignedByName || null,
            };
            fullMap[tid] = metaRec;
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

  if (cacheAll) {
    serverMetaCache = {
      allMeta: fullMap,
      expiresAt: Date.now() + SERVER_META_CACHE_TTL_MS,
    };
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

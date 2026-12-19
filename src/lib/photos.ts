import { coalesceRequest, getCachedValue, setCachedValue } from './client-cache';

export const ALLOWED_PHOTO_MIME_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'application/pdf',
] as const;

export const MAX_PHOTO_BYTES = 5 * 1024 * 1024; // 5 MB

const EXTENSION_BY_MIME: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'application/pdf': 'pdf',
};

/**
 * Resolves a reliable MIME type for selected or dropped image/PDF files,
 * falling back to `.pdf` filename extension when OS folder drops leave MIME empty.
 */
export function normalizeAttachmentMimeType(file: {
  type?: string | null;
  name?: string | null;
}): string {
  const rawType = typeof file.type === 'string' ? file.type.trim().toLowerCase() : '';
  if (rawType && rawType !== 'application/octet-stream') return rawType;
  const lowerName = typeof file.name === 'string' ? file.name.trim().toLowerCase() : '';
  if (lowerName.endsWith('.pdf')) return 'application/pdf';
  if (lowerName.endsWith('.jpg') || lowerName.endsWith('.jpeg')) return 'image/jpeg';
  if (lowerName.endsWith('.png')) return 'image/png';
  if (lowerName.endsWith('.webp')) return 'image/webp';
  if (lowerName.endsWith('.gif')) return 'image/gif';
  return rawType;
}

/**
 * Returns true when a storage path, filename, or signed URL refers to a PDF document.
 */
export function isPdfUrlOrPath(value?: string | null): boolean {
  if (!value || typeof value !== 'string') return false;
  const clean = value.split('?')[0].split('#')[0].trim().toLowerCase();
  return clean.endsWith('.pdf');
}

/**
 * Validates an uploaded or selected image/PDF file's MIME type and size.
 */
export function validatePhotoFile(file: {
  type: string;
  size: number;
  name?: string;
}): string | null {
  const mime = normalizeAttachmentMimeType(file);
  if (!ALLOWED_PHOTO_MIME_TYPES.includes(mime as (typeof ALLOWED_PHOTO_MIME_TYPES)[number])) {
    return 'Please choose a JPG, PNG, WebP, GIF, or PDF file.';
  }
  if (file.size <= 0) {
    return 'The selected file is empty.';
  }
  if (file.size > MAX_PHOTO_BYTES) {
    return 'File must be 5 MB or smaller.';
  }
  return null;
}

/**
 * Maps an allowed image or PDF MIME type to a safe file extension.
 */
export function extensionForMimeType(mimeType: string): string {
  return EXTENSION_BY_MIME[mimeType] || 'jpg';
}

const SAFE_PROOF_PATH_REGEX =
  /^(assigned|completed)\/[a-zA-Z0-9_-]{1,64}\/[a-zA-Z0-9._-]{1,128}\.(jpg|jpeg|png|webp|gif|pdf)$/;

/**
 * Ensures storage paths inside the proofs bucket cannot traverse directories
 * and match strict allowed path + extension patterns.
 */
export function isSafeProofPath(path: string): boolean {
  if (!path || typeof path !== 'string') return false;
  if (path.includes('..') || path.includes('\\') || path.includes('\0')) return false;
  return SAFE_PROOF_PATH_REGEX.test(path);
}

/**
 * Uploads an assignment or completion photo through the authenticated server API.
 */
export async function uploadTaskPhoto(
  file: File,
  kind: 'assigned' | 'completed',
  accessToken: string,
  taskId?: string
): Promise<{ path: string; signedUrl: string | null }> {
  const validationError = validatePhotoFile(file);
  if (validationError) {
    throw new Error(validationError);
  }

  const formData = new FormData();
  formData.append('file', file);
  formData.append('kind', kind);
  if (taskId) {
    formData.append('taskId', taskId);
  }

  const res = await fetch('/api/photos/upload', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
    body: formData,
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || 'Failed to upload photo.');
  }

  return {
    path: data.path,
    signedUrl: data.signedUrl ?? null,
  };
}

/**
 * Uploads multiple assignment or completion photos in bounded parallel batches.
 */
export async function uploadMultipleTaskPhotos(
  files: File[],
  kind: 'assigned' | 'completed',
  accessToken: string,
  taskId?: string
): Promise<{ paths: string[]; signedUrls: string[] }> {
  const paths: string[] = [];
  const signedUrls: string[] = [];
  if (files.length === 0) return { paths, signedUrls };

  const concurrency = 3;
  for (let i = 0; i < files.length; i += concurrency) {
    const batch = files.slice(i, i + concurrency);
    const results = await Promise.all(
      batch.map((f) => uploadTaskPhoto(f, kind, accessToken, taskId))
    );
    for (const r of results) {
      paths.push(r.path);
      if (r.signedUrl) signedUrls.push(r.signedUrl);
    }
  }

  return { paths, signedUrls };
}

const SIGNED_URL_CLIENT_TTL_MS = 20 * 60_000;

/**
 * Fetches temporary signed URLs for private proof paths, returning any fresh
 * client-cached URLs immediately and coalescing concurrent requests for missing paths.
 */
export async function fetchSignedPhotoUrls(
  paths: string[],
  accessToken: string
): Promise<Record<string, string>> {
  const uniquePaths = Array.from(new Set(paths.filter((p) => isSafeProofPath(p))));
  if (uniquePaths.length === 0) return {};

  const resolved: Record<string, string> = {};
  const missing: string[] = [];

  for (const p of uniquePaths) {
    const cachedUrl = getCachedValue<string>(`signed-url:${p}`);
    if (cachedUrl) {
      resolved[p] = cachedUrl;
    } else {
      missing.push(p);
    }
  }

  if (missing.length === 0) {
    return resolved;
  }

  const fetched = await coalesceRequest(
    `signed-urls:${missing.join(',')}`,
    async (): Promise<Record<string, string>> => {
      const res = await fetch('/api/photos/signed-urls', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({ paths: missing }),
      });

      if (!res.ok) return {};
      const data = await res.json().catch(() => ({}));
      return data.urls && typeof data.urls === 'object' ? data.urls : {};
    }
  );

  for (const [path, url] of Object.entries(fetched)) {
    if (typeof url === 'string' && url) {
      resolved[path] = url;
      setCachedValue(`signed-url:${path}`, url, SIGNED_URL_CLIENT_TTL_MS);
    }
  }

  return resolved;
}

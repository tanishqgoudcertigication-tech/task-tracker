export const ALLOWED_PHOTO_MIME_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
] as const;

export const MAX_PHOTO_BYTES = 5 * 1024 * 1024; // 5 MB

const EXTENSION_BY_MIME: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
};

/**
 * Validates an uploaded or selected image file's MIME type and size.
 */
export function validatePhotoFile(file: { type: string; size: number }): string | null {
  if (!ALLOWED_PHOTO_MIME_TYPES.includes(file.type as (typeof ALLOWED_PHOTO_MIME_TYPES)[number])) {
    return 'Please choose a JPG, PNG, WebP, or GIF image.';
  }
  if (file.size <= 0) {
    return 'The selected image file is empty.';
  }
  if (file.size > MAX_PHOTO_BYTES) {
    return 'Photo must be 5 MB or smaller.';
  }
  return null;
}

/**
 * Maps an allowed image MIME type to a safe file extension.
 */
export function extensionForMimeType(mimeType: string): string {
  return EXTENSION_BY_MIME[mimeType] || 'jpg';
}

const SAFE_PROOF_PATH_REGEX =
  /^(assigned|completed)\/[a-zA-Z0-9_-]{1,64}\/[a-zA-Z0-9._-]{1,128}\.(jpg|jpeg|png|webp|gif)$/;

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
 * Fetches temporary signed URLs for a set of private proof storage paths.
 */
export async function fetchSignedPhotoUrls(
  paths: string[],
  accessToken: string
): Promise<Record<string, string>> {
  const uniquePaths = Array.from(new Set(paths.filter((p) => isSafeProofPath(p))));
  if (uniquePaths.length === 0) return {};

  const res = await fetch('/api/photos/signed-urls', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({ paths: uniquePaths }),
  });

  if (!res.ok) return {};
  const data = await res.json().catch(() => ({}));
  return (data.urls && typeof data.urls === 'object') ? data.urls : {};
}

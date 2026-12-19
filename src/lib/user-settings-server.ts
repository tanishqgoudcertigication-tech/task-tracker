import type { SupabaseClient } from '@supabase/supabase-js';
import { isValidChatAttachmentPath } from './chat';
import {
  DEFAULT_USER_SETTINGS,
  mergeAndValidateSettings,
  type UserSettings,
} from './user-settings';

const PROOFS_BUCKET = 'proofs';
const SETTINGS_PREFIX = 'user-settings';

function safeUserKey(userId: string): string | null {
  if (!userId || !/^[a-zA-Z0-9_-]{1,128}$/.test(userId)) return null;
  return `${SETTINGS_PREFIX}/${userId}.json`;
}

/**
 * Loads a user's extended profile and customization settings from private storage.
 */
export async function loadUserSettings(
  supabaseAdmin: SupabaseClient,
  userId: string,
  fallbackName: string = ''
): Promise<UserSettings> {
  const path = safeUserKey(userId);
  if (!path) return DEFAULT_USER_SETTINGS;

  try {
    const { data: blob, error } = await supabaseAdmin.storage
      .from(PROOFS_BUCKET)
      .download(path);
    if (error || !blob) {
      return {
        ...DEFAULT_USER_SETTINGS,
        profile: {
          ...DEFAULT_USER_SETTINGS.profile,
          displayName: fallbackName,
        },
      };
    }
    const parsed = JSON.parse(await blob.text());
    return mergeAndValidateSettings(DEFAULT_USER_SETTINGS, parsed, fallbackName);
  } catch {
    return {
      ...DEFAULT_USER_SETTINGS,
      profile: {
        ...DEFAULT_USER_SETTINGS.profile,
        displayName: fallbackName,
      },
    };
  }
}

/**
 * Persists validated user settings to private storage under the caller's own key.
 */
export async function saveUserSettings(
  supabaseAdmin: SupabaseClient,
  userId: string,
  settings: UserSettings
): Promise<{ ok: boolean; error?: string }> {
  const path = safeUserKey(userId);
  if (!path) return { ok: false, error: 'Invalid user identifier.' };

  if (
    settings.profile.avatarPath !== null &&
    !isValidChatAttachmentPath(settings.profile.avatarPath, userId)
  ) {
    return { ok: false, error: 'Invalid or unauthorized avatar path.' };
  }

  const { error } = await supabaseAdmin.storage
    .from(PROOFS_BUCKET)
    .upload(path, Buffer.from(JSON.stringify(settings), 'utf8'), {
      contentType: 'application/json',
      upsert: true,
    });

  if (error) return { ok: false, error: error.message };
  return { ok: true };
}

/**
 * Creates a short-lived signed URL for a user's private avatar image if configured.
 */
export async function getSignedAvatarUrl(
  supabaseAdmin: SupabaseClient,
  avatarPath: string | null,
  ownerUserId: string
): Promise<string | null> {
  if (!avatarPath || !isValidChatAttachmentPath(avatarPath, ownerUserId)) {
    return null;
  }
  try {
    const storageApi = supabaseAdmin.storage.from(PROOFS_BUCKET) as {
      createSignedUrl?: (
        path: string,
        expiresIn: number
      ) => Promise<{ data?: { signedUrl?: string | null } | null }>;
    };
    if (typeof storageApi.createSignedUrl !== 'function') return null;
    const res = await storageApi.createSignedUrl(avatarPath, 3600);
    return res?.data?.signedUrl ?? null;
  } catch {
    return null;
  }
}

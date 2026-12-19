import { NextResponse } from 'next/server';
import { getSupabaseAdmin, verifyAuthenticatedUser } from '@/lib/supabase-admin';
import { isValidChatAttachmentPath } from '@/lib/chat';
import { consumeRateLimit } from '@/lib/security';
import { mergeAndValidateSettings } from '@/lib/user-settings';
import {
  getSignedAvatarUrl,
  loadUserSettings,
  saveUserSettings,
} from '@/lib/user-settings-server';

/**
 * Returns the authenticated user's settings, signed avatar URL, or personal data export.
 */
export async function GET(request: Request) {
  try {
    const { user, profile, errorResponse } = await verifyAuthenticatedUser(request);
    if (errorResponse) return errorResponse;
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const supabaseAdmin = getSupabaseAdmin();
    const fallbackName = profile?.name || user.email || '';
    const settings = await loadUserSettings(supabaseAdmin, user.id, fallbackName);

    const url = new URL(request.url);
    if (url.searchParams.get('export') === '1') {
      const [tasksRes, subsRes] = await Promise.all([
        supabaseAdmin
          .from('tasks')
          .select('id, date, title, assigned_to')
          .or(`assigned_to.is.null,assigned_to.eq.${user.id}`)
          .order('date', { ascending: false })
          .limit(1000),
        supabaseAdmin
          .from('submissions')
          .select('id, date, status, task_status')
          .eq('user_id', user.id)
          .order('date', { ascending: false })
          .limit(1000),
      ]);

      return NextResponse.json({
        exportedAt: new Date().toISOString(),
        account: {
          id: user.id,
          email: user.email,
          role: profile?.role || 'teammate',
          name: profile?.name || fallbackName,
        },
        settings,
        tasks: tasksRes.data || [],
        submissions: subsRes.data || [],
      });
    }

    const avatarUrl = await getSignedAvatarUrl(
      supabaseAdmin,
      settings.profile.avatarPath,
      user.id
    );

    return NextResponse.json({ settings, avatarUrl });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Internal server error';
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}

/**
 * Updates the authenticated user's own profile setup fields and customization preferences.
 */
export async function PATCH(request: Request) {
  try {
    const { user, profile, errorResponse } = await verifyAuthenticatedUser(request);
    if (errorResponse) return errorResponse;
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const limit = consumeRateLimit(`settings:update:${user.id}`, 40, 60_000);
    if (!limit.allowed) {
      return NextResponse.json(
        { error: 'Too many settings updates. Please wait a moment.' },
        { status: 429, headers: { 'Retry-After': String(limit.retryAfterSeconds) } }
      );
    }

    const body = await request.json().catch(() => null);
    if (!body || typeof body !== 'object') {
      return NextResponse.json({ error: 'Invalid settings payload.' }, { status: 400 });
    }

    const supabaseAdmin = getSupabaseAdmin();
    const fallbackName = profile?.name || user.email || '';
    const existing = await loadUserSettings(supabaseAdmin, user.id, fallbackName);
    const merged = mergeAndValidateSettings(existing, body, fallbackName);

    // Reject unauthorized avatar paths before persisting
    if (
      merged.profile.avatarPath !== null &&
      !isValidChatAttachmentPath(merged.profile.avatarPath, user.id)
    ) {
      return NextResponse.json(
        { error: 'Invalid or unauthorized avatar path.' },
        { status: 400 }
      );
    }

    const saved = await saveUserSettings(supabaseAdmin, user.id, merged);
    if (!saved.ok) {
      return NextResponse.json(
        { error: saved.error || 'Failed to save settings.' },
        { status: 500 }
      );
    }

    // Keep profiles.name synced so leaderboard, chat, and notifications reflect changes
    const nextDisplayName = merged.profile.displayName.trim();
    if (nextDisplayName && nextDisplayName !== (profile?.name || '')) {
      await supabaseAdmin
        .from('profiles')
        .update({ name: nextDisplayName })
        .eq('id', user.id);
    }

    const avatarUrl = await getSignedAvatarUrl(
      supabaseAdmin,
      merged.profile.avatarPath,
      user.id
    );

    return NextResponse.json({ settings: merged, avatarUrl });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Internal server error';
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}

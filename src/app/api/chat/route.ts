import { NextResponse } from 'next/server';
import { getSupabaseAdmin, verifyAuthenticatedUser } from '@/lib/supabase-admin';
import {
  canAccessChannel,
  getDmChannelId,
  parseDmParticipants,
  sanitizeChatText,
  TEAM_CHANNEL_ID,
  type ChatMessage,
} from '@/lib/chat';
import { listChannelMessages, saveChatMessage } from '@/lib/chat-server';
import { consumeRateLimit, generateSecureId } from '@/lib/security';

/**
 * Loads messages for an authorized Team/DM channel or returns latest thread previews.
 */
export async function GET(request: Request) {
  try {
    const { user, errorResponse } = await verifyAuthenticatedUser(request);
    if (errorResponse) return errorResponse;
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const url = new URL(request.url);
    const overview = url.searchParams.get('overview') === '1';
    const supabaseAdmin = getSupabaseAdmin();

    if (overview) {
      const { data: profiles, error: profilesErr } = await supabaseAdmin
        .from('profiles')
        .select('id')
        .neq('id', user.id)
        .limit(50);

      if (profilesErr) {
        return NextResponse.json({ error: profilesErr.message }, { status: 400 });
      }

      const channelIds = [
        TEAM_CHANNEL_ID,
        ...(profiles || []).map((p) => getDmChannelId(user.id, String(p.id))),
      ];

      const previews = await Promise.all(
        channelIds.map(async (cid) => {
          const latest = await listChannelMessages(supabaseAdmin, cid, 1);
          return {
            channelId: cid,
            lastMessage: latest.length > 0 ? latest[latest.length - 1] : null,
          };
        })
      );

      return NextResponse.json({ previews });
    }

    const channelId = (url.searchParams.get('channelId') || TEAM_CHANNEL_ID).trim();
    if (!canAccessChannel(channelId, user.id)) {
      return NextResponse.json(
        { error: 'Forbidden: You do not have access to this chat channel.' },
        { status: 403 }
      );
    }

    const limitParam = parseInt(url.searchParams.get('limit') || '80', 10);
    const limit = Number.isFinite(limitParam) ? Math.min(Math.max(1, limitParam), 200) : 80;
    const messages = await listChannelMessages(supabaseAdmin, channelId, limit);

    return NextResponse.json({ channelId, messages });
  } catch (err: unknown) {
    console.error('Unexpected error fetching chat:', err);
    const message = err instanceof Error ? err.message : 'Internal server error';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

/**
 * Validates and persists a new chat message to either the Team Room or a 1-on-1 DM.
 */
export async function POST(request: Request) {
  try {
    const { user, profile, errorResponse } = await verifyAuthenticatedUser(request);
    if (errorResponse) return errorResponse;
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const limit = consumeRateLimit(`chat:send:${user.id}`, 60, 60_000);
    if (!limit.allowed) {
      return NextResponse.json(
        { error: 'You are sending messages too quickly. Please wait a moment.' },
        { status: 429, headers: { 'Retry-After': String(limit.retryAfterSeconds) } }
      );
    }

    const body = await request.json().catch(() => null);
    if (!body || typeof body !== 'object') {
      return NextResponse.json({ error: 'Invalid chat message payload.' }, { status: 400 });
    }

    const channelId =
      typeof body.channelId === 'string' && body.channelId.trim()
        ? body.channelId.trim()
        : TEAM_CHANNEL_ID;

    if (!canAccessChannel(channelId, user.id)) {
      return NextResponse.json(
        { error: 'Forbidden: Cannot post to this chat channel.' },
        { status: 403 }
      );
    }

    const text = sanitizeChatText(typeof body.text === 'string' ? body.text : '');
    if (!text) {
      return NextResponse.json({ error: 'Message text cannot be empty.' }, { status: 400 });
    }

    const supabaseAdmin = getSupabaseAdmin();
    let recipientId: string | null = null;

    if (channelId !== TEAM_CHANNEL_ID) {
      const participants = parseDmParticipants(channelId);
      if (!participants) {
        return NextResponse.json({ error: 'Invalid direct message channel.' }, { status: 400 });
      }
      recipientId = participants[0] === user.id ? participants[1] : participants[0];
      const { data: recipient, error: recErr } = await supabaseAdmin
        .from('profiles')
        .select('id')
        .eq('id', recipientId)
        .single();
      if (recErr || !recipient) {
        return NextResponse.json({ error: 'Recipient user does not exist.' }, { status: 400 });
      }
    }

    const clientMsgId =
      typeof body.id === 'string' && /^[a-zA-Z0-9_-]{6,64}$/.test(body.id)
        ? body.id
        : `msg-${generateSecureId(12)}`;

    const nowMs = Date.now();
    const message: ChatMessage = {
      id: clientMsgId,
      channelId,
      senderId: user.id,
      senderName: profile?.name || user.email || 'Teammate',
      senderRole:
        profile?.role === 'admin'
          ? 'admin'
          : profile?.role === 'teammate'
            ? 'teammate'
            : null,
      recipientId,
      text,
      createdAt: new Date(nowMs).toISOString(),
      createdAtMs: nowMs,
    };

    const saved = await saveChatMessage(supabaseAdmin, message);
    if (!saved.ok) {
      return NextResponse.json(
        { error: saved.error || 'Failed to save message.' },
        { status: 500 }
      );
    }

    return NextResponse.json({ message }, { status: 201 });
  } catch (err: unknown) {
    console.error('Unexpected error sending chat message:', err);
    const message = err instanceof Error ? err.message : 'Internal server error';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

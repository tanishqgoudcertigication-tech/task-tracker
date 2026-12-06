import { NextResponse } from 'next/server';
import { getSupabaseAdmin, verifyAuthenticatedUser } from '@/lib/supabase-admin';
import { extensionForMimeType, validatePhotoFile } from '@/lib/photos';
import { consumeRateLimit, generateSecureId, verifyImageMagicBytes } from '@/lib/security';

const PROOFS_BUCKET = 'proofs';

/**
 * Uploads a task reference photo ("assigned") or task completion proof ("completed")
 * into the private proofs bucket for any authenticated user.
 */
export async function POST(request: Request) {
  try {
    const { user, errorResponse } = await verifyAuthenticatedUser(request);
    if (errorResponse) return errorResponse;
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const limit = consumeRateLimit(`upload:${user.id}`, 30, 10 * 60_000);
    if (!limit.allowed) {
      return NextResponse.json(
        { error: 'Too many photo uploads. Please wait a few minutes and try again.' },
        { status: 429, headers: { 'Retry-After': String(limit.retryAfterSeconds) } }
      );
    }

    const formData = await request.formData();
    const fileEntry = formData.get('file');
    const kindEntry = formData.get('kind');
    const taskIdEntry = formData.get('taskId');

    if (!(fileEntry instanceof File)) {
      return NextResponse.json({ error: 'An image file is required.' }, { status: 400 });
    }

    const validationError = validatePhotoFile({
      type: fileEntry.type,
      size: fileEntry.size,
    });
    if (validationError) {
      return NextResponse.json({ error: validationError }, { status: 400 });
    }

    const arrayBuffer = await fileEntry.arrayBuffer();
    const bytes = new Uint8Array(arrayBuffer);
    if (!verifyImageMagicBytes(bytes, fileEntry.type)) {
      return NextResponse.json(
        { error: 'Invalid or corrupted image file signature.' },
        { status: 400 }
      );
    }

    const kind = kindEntry === 'completed' ? 'completed' : 'assigned';
    const ext = extensionForMimeType(fileEntry.type);
    const uniqueSuffix = `${Date.now()}-${generateSecureId(8)}`;
    const safeTaskId =
      typeof taskIdEntry === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(taskIdEntry)
        ? `${taskIdEntry}-`
        : '';

    const storagePath =
      kind === 'completed'
        ? `completed/${user.id}/${safeTaskId}${uniqueSuffix}.${ext}`
        : `assigned/${user.id}/${safeTaskId}${uniqueSuffix}.${ext}`;

    const buffer = Buffer.from(arrayBuffer);

    const supabaseAdmin = getSupabaseAdmin();
    const { error: uploadError } = await supabaseAdmin.storage
      .from(PROOFS_BUCKET)
      .upload(storagePath, buffer, {
        contentType: fileEntry.type,
        upsert: false,
      });

    if (uploadError) {
      return NextResponse.json({ error: uploadError.message }, { status: 400 });
    }

    const { data: signedData } = await supabaseAdmin.storage
      .from(PROOFS_BUCKET)
      .createSignedUrl(storagePath, 3600);

    return NextResponse.json(
      {
        path: storagePath,
        signedUrl: signedData?.signedUrl ?? null,
      },
      { status: 201 }
    );
  } catch (err: unknown) {
    console.error('Unexpected error uploading photo:', err);
    const message = err instanceof Error ? err.message : 'Internal server error';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

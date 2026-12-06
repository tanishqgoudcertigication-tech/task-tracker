import { NextResponse } from 'next/server';
import { getSupabaseAdmin, verifyAuthenticatedUser } from '@/lib/supabase-admin';
import { isSafeProofPath } from '@/lib/photos';
import { getSignedUrlsCached } from '@/lib/task-meta-server';

/**
 * Generates temporary signed URLs for private proof/reference photo paths.
 */
export async function POST(request: Request) {
  try {
    const { user, errorResponse } = await verifyAuthenticatedUser(request);
    if (errorResponse) return errorResponse;
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const body = await request.json().catch(() => null);
    const rawPaths: unknown[] = Array.isArray(body?.paths) ? body.paths : [];

    const validPaths = Array.from(
      new Set<string>(
        rawPaths.filter(
          (item): item is string =>
            typeof item === 'string' && isSafeProofPath(item)
        )
      )
    ).slice(0, 200);

    if (validPaths.length === 0) {
      return NextResponse.json({ urls: {} });
    }

    const supabaseAdmin = getSupabaseAdmin();
    const urls = await getSignedUrlsCached(supabaseAdmin, validPaths);

    return NextResponse.json({ urls });
  } catch (err: unknown) {
    console.error('Unexpected error creating signed URLs:', err);
    const message = err instanceof Error ? err.message : 'Internal server error';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

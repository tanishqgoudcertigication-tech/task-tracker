import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import { getSupabaseAdmin } from '@/lib/supabase-admin';
import { getTodayIST } from '@/lib/date';
import { hasCustomEmailProvider, sendDeadlineReminderEmail } from '@/lib/email';

function isValidCronAuth(authHeader: string | null, secret: string): boolean {
  if (!authHeader || !authHeader.startsWith('Bearer ')) return false;
  const provided = Buffer.from(authHeader.slice(7).trim(), 'utf8');
  const expected = Buffer.from(secret, 'utf8');
  if (provided.length !== expected.length || expected.length === 0) return false;
  return crypto.timingSafeEqual(provided, expected);
}

/**
 * Scheduled endpoint that emails teammates with unsubmitted tasks for today.
 * Protected by constant-time CRON_SECRET Bearer authentication.
 */
export async function POST(request: Request) {
  const cronSecret = process.env.CRON_SECRET?.trim();
  if (!cronSecret) {
    return NextResponse.json(
      { skipped: true, reason: 'CRON_SECRET is not configured.' },
      { status: 503 }
    );
  }

  if (!isValidCronAuth(request.headers.get('authorization'), cronSecret)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  if (!hasCustomEmailProvider()) {
    return NextResponse.json({
      skipped: true,
      reason: 'No SMTP/Resend email provider configured.',
    });
  }

  try {
    const today = getTodayIST();
    const supabaseAdmin = getSupabaseAdmin();

    const [profilesRes, tasksRes, subsRes] = await Promise.all([
      supabaseAdmin
        .from('profiles')
        .select('id, name, email, role')
        .eq('role', 'teammate'),
      supabaseAdmin
        .from('tasks')
        .select('id, title, assigned_to')
        .eq('date', today),
      supabaseAdmin
        .from('submissions')
        .select('user_id')
        .eq('date', today),
    ]);

    if (profilesRes.error) throw profilesRes.error;
    if (tasksRes.error) throw tasksRes.error;
    if (subsRes.error) throw subsRes.error;

    const submittedUserIds = new Set(
      (subsRes.data || []).map((s) => String(s.user_id))
    );
    const todaysTasks = tasksRes.data || [];

    let sentCount = 0;
    const failures: string[] = [];

    for (const tm of profilesRes.data || []) {
      if (!tm.email || submittedUserIds.has(String(tm.id))) continue;
      const pending = todaysTasks.filter(
        (t) => t.assigned_to === null || t.assigned_to === tm.id
      );
      if (pending.length === 0) continue;

      try {
        await sendDeadlineReminderEmail({
          to: tm.email,
          name: tm.name || tm.email,
          date: today,
          pendingCount: pending.length,
        });
        sentCount += 1;
      } catch (err: unknown) {
        failures.push(
          `${tm.id}: ${err instanceof Error ? err.message : 'send failed'}`
        );
      }
    }

    return NextResponse.json({
      date: today,
      sentCount,
      failureCount: failures.length,
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Internal server error';
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}

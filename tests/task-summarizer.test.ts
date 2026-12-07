import { describe, expect, it } from 'vitest';
import {
  rebuildTaskSummary,
  summarizeAndPlanTasks,
} from '@/lib/task-summarizer';
import type { Profile } from '@/lib/supabase';

const TEAM_MEMBERS: Profile[] = [
  { id: 'u-alice', name: 'Alice Johnson', role: 'admin', email: 'alice@company.com' },
  { id: 'u-bob', name: 'Bob Patel', role: 'teammate', email: 'bob@company.com' },
  { id: 'u-carol', name: 'Carol Diaz', role: 'teammate', email: 'carol@company.com' },
];

describe('task-summarizer helper', () => {
  it('summarizes a multi-person brief, infers dates, and matches assignees', () => {
    const rawText = `
      Hi team, please make sure:
      1. Tomorrow morning Alice needs to inspect floor inventory and fire exits.
      2. Bob should prepare the weekly client billing report by 2026-12-10.
      3. Everyone must update shift handover logs.
      4. Calibrate barcode scanner at reception.
    `;

    const plan = summarizeAndPlanTasks({
      rawText,
      members: TEAM_MEMBERS,
      defaultDate: '2026-12-07',
      giverId: 'u-alice',
    });

    expect(plan.totalTasks).toBe(4);
    expect(plan.needsReviewCount).toBe(1);
    expect(plan.overview).toContain('Summarized 4 tasks');

    expect(plan.items[0]).toMatchObject({
      title: 'Inspect floor inventory and fire exits',
      assignedTo: 'u-alice',
      assignedLabel: 'Alice Johnson',
      matchConfidence: 'matched',
      date: '2026-12-08',
    });

    expect(plan.items[1]).toMatchObject({
      title: 'Prepare the weekly client billing report',
      assignedTo: 'u-bob',
      assignedLabel: 'Bob Patel',
      matchConfidence: 'matched',
      date: '2026-12-10',
    });

    expect(plan.items[2]).toMatchObject({
      title: 'Update shift handover logs',
      assignedTo: null,
      assignedLabel: 'Everyone',
      matchConfidence: 'matched',
      date: '2026-12-07',
    });

    expect(plan.items[3]).toMatchObject({
      title: 'Calibrate barcode scanner at reception',
      assignedTo: null,
      matchConfidence: 'needs_review',
    });
  });

  it('matches email addresses, giver self-assignments, and compound sentences cleanly', () => {
    const rawText =
      'carol@company.com needs to verify supplier invoices and I will audit petty cash.';

    const plan = summarizeAndPlanTasks({
      rawText,
      members: TEAM_MEMBERS,
      defaultDate: '2026-12-07',
      giverId: 'u-bob',
    });

    expect(plan.items).toHaveLength(2);
    expect(plan.items[0]).toMatchObject({
      title: 'Verify supplier invoices',
      assignedTo: 'u-carol',
      matchConfidence: 'matched',
    });
    expect(plan.items[1]).toMatchObject({
      title: 'Audit petty cash',
      assignedTo: 'u-bob',
      assignedLabel: 'Bob Patel',
      matchConfidence: 'matched',
    });
  });

  it('rebuilds total summary dynamically when drafts are edited or unchecked', () => {
    const initial = summarizeAndPlanTasks({
      rawText: 'Alice: check servers\nCheck lobby plants',
      members: TEAM_MEMBERS,
      defaultDate: '2026-12-07',
    });

    expect(initial.totalTasks).toBe(2);
    expect(initial.needsReviewCount).toBe(1);

    const validated = initial.items.map((item, idx) =>
      idx === 1
        ? {
            ...item,
            assignedTo: 'u-carol',
            assignedLabel: 'Carol Diaz',
            matchConfidence: 'matched' as const,
          }
        : { ...item, included: false }
    );

    const rebuilt = rebuildTaskSummary(validated, initial.sourceWordCount);
    expect(rebuilt.totalTasks).toBe(1);
    expect(rebuilt.needsReviewCount).toBe(0);
    expect(rebuilt.breakdown).toEqual([
      { assignedTo: 'u-carol', name: 'Carol Diaz', count: 1 },
    ]);
    expect(rebuilt.overview).toContain('Carol Diaz (1)');
  });
});

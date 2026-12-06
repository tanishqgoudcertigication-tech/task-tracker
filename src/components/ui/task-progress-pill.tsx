'use client';

import React from 'react';
import type { TaskProgressState } from '@/lib/task-progress';

interface TaskProgressPillProps {
  state: TaskProgressState;
  label: string;
  percent: number;
  taskTitle: string;
}

const BADGE_STYLES: Record<TaskProgressState, string> = {
  completed_approved: 'bg-[#34C759]/15 text-[var(--tt-green)] border-[#34C759]/30',
  completed_pending: 'bg-[#FFB020]/15 text-[var(--tt-amber)] border-[#FFB020]/30',
  completed_rejected: 'bg-[#FF3B30]/15 text-[var(--tt-accent)] border-[#FF3B30]/30',
  not_done: 'bg-[#FF3B30]/15 text-[var(--tt-accent)] border-[#FF3B30]/30',
  missed: 'bg-[#FF3B30]/15 text-[var(--tt-accent)] border-[#FF3B30]/30',
  awaiting: 'bg-[var(--tt-surface)] text-[var(--tt-text-muted)] border-[var(--tt-border)]',
};

const ACCENT_BY_STATE: Record<TaskProgressState, string> = {
  completed_approved: 'var(--tt-green)',
  completed_pending: 'var(--tt-amber)',
  completed_rejected: 'var(--tt-accent)',
  not_done: 'var(--tt-accent)',
  missed: 'var(--tt-accent)',
  awaiting: 'var(--tt-text-muted)',
};

/**
 * Accessible semantic task-progress badge and native <progress> meter.
 */
export function TaskProgressPill({
  state,
  label,
  percent,
  taskTitle,
}: TaskProgressPillProps) {
  const clamped = Math.max(0, Math.min(100, Math.round(percent)));

  return (
    <div className="space-y-1.5 min-w-[125px]">
      <div className="flex items-center justify-between gap-2">
        <span
          className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] font-semibold border whitespace-nowrap ${BADGE_STYLES[state]}`}
        >
          <span>{label}</span>
        </span>
        <span className="text-[10px] font-mono text-[var(--tt-text-muted)]">{clamped}%</span>
      </div>
      <progress
        value={clamped}
        max={100}
        aria-label={`Completion progress for ${taskTitle}: ${clamped}%`}
        className="block w-full h-1.5 rounded-full overflow-hidden"
        style={{ accentColor: ACCENT_BY_STATE[state] }}
      />
    </div>
  );
}

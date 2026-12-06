import { describe, expect, it } from 'vitest';
import {
  formatISTDisplayDate,
  formatMonthYear,
  generate365Days,
  getDaysElapsed,
  getMonthDays,
  getTodayIST,
} from '@/lib/date';

describe('date utilities', () => {
  it('getTodayIST returns a valid YYYY-MM-DD date string', () => {
    const today = getTodayIST();
    expect(today).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('formatISTDisplayDate formats YYYY-MM-DD into readable display text', () => {
    const formatted = formatISTDisplayDate('2026-10-29');
    expect(formatted).toContain('2026');
    expect(formatted).toContain('Oct');
    expect(formatted).toContain('29');
  });

  it('generate365Days creates 365 consecutive days including leap day', () => {
    const days = generate365Days('2024-02-28');
    expect(days).toHaveLength(365);
    expect(days[0]).toBe('2024-02-28');
    expect(days[1]).toBe('2024-02-29');
    expect(days[2]).toBe('2024-03-01');
  });

  it('generate365Days skips Feb 29 in non-leap years', () => {
    const days = generate365Days('2026-02-28');
    expect(days).toHaveLength(365);
    expect(days[0]).toBe('2026-02-28');
    expect(days[1]).toBe('2026-03-01');
  });

  it('getDaysElapsed handles future start, same day, and multi-day spans', () => {
    expect(getDaysElapsed('2026-12-10', '2026-12-06')).toBe(0);
    expect(getDaysElapsed('2026-12-06', '2026-12-06')).toBe(1);
    expect(getDaysElapsed('2026-01-01', '2026-01-10')).toBe(10);
    expect(getDaysElapsed('2026-01-30', '2026-02-02')).toBe(4);
  });

  it('formatMonthYear formats 0-indexed months accurately', () => {
    expect(formatMonthYear(2026, 9)).toBe('October 2026');
    expect(formatMonthYear(2026, 0)).toBe('January 2026');
  });

  it('getMonthDays returns exact day counts for leap/non-leap February and 30/31-day months', () => {
    const febLeap = getMonthDays(2024, 2);
    expect(febLeap).toHaveLength(29);
    expect(febLeap[28].date).toBe('2024-02-29');

    const febNonLeap = getMonthDays(2026, 2);
    expect(febNonLeap).toHaveLength(28);
    expect(febNonLeap[0].date).toBe('2026-02-01');

    const apr = getMonthDays(2026, 4);
    expect(apr).toHaveLength(30);

    const dec = getMonthDays(2026, 12);
    expect(dec).toHaveLength(31);
    expect(dec[30].date).toBe('2026-12-31');
  });
});

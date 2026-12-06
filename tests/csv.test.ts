import { describe, expect, it } from 'vitest';
import { parseAndValidateCSV } from '@/lib/csv';

const TEAMMATES = {
  'alice@example.com': {
    id: 'user-alice',
    name: 'Alice',
    email: 'alice@example.com',
  },
  'bob@example.com': {
    id: 'user-bob',
    name: 'Bob',
    email: 'bob@example.com',
  },
};

describe('parseAndValidateCSV', () => {
  it('fails with errorSummary when input is empty or whitespace', () => {
    const res = parseAndValidateCSV('   \n  ', TEAMMATES);
    expect(res.hasErrors).toBe(true);
    expect(res.totalValid).toBe(0);
    expect(res.errorSummary).toBe('The uploaded file is empty.');
  });

  it('fails when required date or title columns are missing', () => {
    const res = parseAndValidateCSV('task_name,email\nCheck stock,alice@example.com', TEAMMATES);
    expect(res.hasErrors).toBe(true);
    expect(res.errorSummary).toContain("'date' and 'title'");
  });

  it('parses valid rows, quoted fields with commas/quotes, and case-insensitive emails', () => {
    const csv = [
      'date,title,assigned_email',
      '2026-12-06,"Audit ""Aisle 3"", North Wing",ALICE@EXAMPLE.COM',
      '2026-12-07,Daily standup,',
    ].join('\n');

    const res = parseAndValidateCSV(csv, TEAMMATES);
    expect(res.hasErrors).toBe(false);
    expect(res.errorSummary).toBeNull();
    expect(res.totalValid).toBe(2);
    expect(res.rows[0]).toMatchObject({
      rowNum: 1,
      date: '2026-12-06',
      title: 'Audit "Aisle 3", North Wing',
      assigned_to: 'user-alice',
      error: null,
    });
    expect(res.rows[1]).toMatchObject({
      rowNum: 2,
      date: '2026-12-07',
      title: 'Daily standup',
      assigned_to: null,
      error: null,
    });
  });

  it('flags invalid calendar dates, missing titles, and unknown teammate emails', () => {
    const csv = [
      'date,title,assigned_email',
      '2026-02-30,Invalid leap/cal date,alice@example.com',
      '2026-12-06,,alice@example.com',
      '2026-12-06,Valid title,unknown@example.com',
      '2026-12-06,Good row,bob@example.com',
    ].join('\n');

    const res = parseAndValidateCSV(csv, TEAMMATES);
    expect(res.hasErrors).toBe(true);
    expect(res.totalValid).toBe(1);
    expect(res.rows[0].error).toContain('Invalid date');
    expect(res.rows[1].error).toBe('Title is missing or empty');
    expect(res.rows[2].error).toContain('No teammate found');
    expect(res.rows[3].error).toBeNull();
  });
});

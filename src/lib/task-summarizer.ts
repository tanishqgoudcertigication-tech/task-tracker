import type { Profile } from './supabase';
import { formatISTDisplayDate } from './date';

export type AssigneeMatchConfidence = 'matched' | 'default' | 'needs_review';

export interface SummarizedTaskItem {
  localId: string;
  title: string;
  sourceText: string;
  assignedTo: string | null;
  assignedLabel: string;
  matchConfidence: AssigneeMatchConfidence;
  date: string;
  included: boolean;
}

export interface AssigneeBreakdownEntry {
  assignedTo: string | null;
  name: string;
  count: number;
}

export interface SummarizedTaskPlan {
  overview: string;
  totalTasks: number;
  sourceWordCount: number;
  needsReviewCount: number;
  breakdown: AssigneeBreakdownEntry[];
  items: SummarizedTaskItem[];
}

export interface SummarizeTaskInput {
  rawText: string;
  members: Profile[];
  defaultDate: string;
  defaultAssigneeId?: string | null;
  giverId?: string | null;
}

function shiftIsoDate(isoDate: string, deltaDays: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  if (!y || !m || !d) return isoDate;
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  const sy = dt.getUTCFullYear();
  const sm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const sd = String(dt.getUTCDate()).padStart(2, '0');
  return `${sy}-${sm}-${sd}`;
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const PREAMBLE_PATTERNS: RegExp[] = [
  /^(?:hi|hello|hey)\s+(?:team|all|everyone|folks)[,!:\s-]*/i,
  /^(?:team|everyone|all)[,:!]\s+/i,
  /^(?:here\s+(?:are|is)\s+(?:the\s+)?(?:tasks?|plan|agenda|work|summary|items?)\s*(?:for\s+\w+)?[:\-\s]*)/i,
  /^(?:please\s+note|note|fyi|reminder|summary|tasks?|action\s+items?)[:\-\s]+/i,
  /^(?:please\s+)?(?:make\s+sure(?:\s+that)?|be\s+sure(?:\s+that)?|do\s+the\s+following)\s*[:\-]?\s*$/i,
  /^(?:please\s+)?(?:make\s+sure(?:\s+that)?|be\s+sure(?:\s+that)?)\s*[:\-]\s*/i,
];

function stripAllPreambles(input: string): string {
  let out = input.trim();
  let changed = true;
  while (changed && out) {
    changed = false;
    for (const re of PREAMBLE_PATTERNS) {
      const next = out.replace(re, '').trim();
      if (next !== out) {
        out = next;
        changed = true;
      }
    }
  }
  return out;
}

const FILLER_VERB_PREFIXES: RegExp[] = [
  /^(?:please\s+)?(?:make\s+sure\s+(?:to\s+)?|don'?t\s+forget\s+(?:to\s+)?|be\s+sure\s+(?:to\s+)?)/i,
  /^(?:could\s+you\s+(?:please\s+)?|can\s+you\s+(?:please\s+)?|kindly\s+|please\s+)/i,
  /^(?:we\s+need\s+(?:someone\s+)?to\s+|someone\s+(?:needs|has)\s+to\s+)/i,
  /^(?:needs\s+to\s+|need\s+to\s+|has\s+to\s+|have\s+to\s+|must\s+|should\s+|will\s+|to\s+)/i,
];

const LIST_PREFIX_RE = /^(?:[-*•–—]+|\d+[.)]|\[[ xX]?\])\s+/;

function cleanMemberName(member: Profile): string {
  return (member.name || member.email || 'Member').trim();
}

interface AssigneeMatch {
  assignedTo: string | null;
  label: string;
  confidence: AssigneeMatchConfidence;
  matchedText?: string;
}

function detectDateInClause(
  clause: string,
  fallbackDate: string,
  anchorDefaultDate: string = fallbackDate
): string {
  const isoMatch = clause.match(/\b(\d{4}-\d{2}-\d{2})\b/);
  if (isoMatch) return isoMatch[1];

  if (/\btomorrow\b/i.test(clause)) {
    return shiftIsoDate(anchorDefaultDate, 1);
  }
  return fallbackDate;
}

function stripDateTokens(text: string): string {
  return text
    .replace(/\bby\s+tomorrow\b/gi, '')
    .replace(/\btomorrow\s+(?:morning|afternoon|evening)?\b/gi, '')
    .replace(/\b(?:on|by|for)\s+\d{4}-\d{2}-\d{2}\b/gi, '')
    .replace(/\b\d{4}-\d{2}-\d{2}\b/g, '')
    .replace(/^(?:for\s+)?(?:today|tomorrow)\s*[:,]?\s*/i, '');
}

function findAssigneeInClause(
  clause: string,
  members: Profile[],
  giverId?: string | null
): AssigneeMatch | null {
  const trimmed = stripDateTokens(clause).trim();
  if (!trimmed) return null;

  // 1. Check email matches directly anywhere in clause
  for (const member of members) {
    if (!member.email) continue;
    const emailRe = new RegExp(`\\b${escapeRegExp(member.email)}\\b`, 'i');
    const hit = trimmed.match(emailRe);
    if (hit) {
      return {
        assignedTo: member.id,
        label: cleanMemberName(member),
        confidence: 'matched',
        matchedText: hit[0],
      };
    }
  }

  // 2. Check explicit broadcast / self references
  if (
    /^(?:everyone|everybody|all(?:\s+teammates|\s+members)?|team)\s*(?:[:\-]|should|must|will|needs?\s+to|has\s+to|to)\b/i.test(
      trimmed
    ) ||
    /\b(?:assign(?:ed)?\s+to\s+everyone|for\s+everyone|for\s+the\s+(?:whole\s+)?team)\b/i.test(
      trimmed
    )
  ) {
    return {
      assignedTo: null,
      label: 'Everyone',
      confidence: 'matched',
      matchedText: trimmed.match(
        /^(?:everyone|everybody|all(?:\s+teammates|\s+members)?|team)|(?:assign(?:ed)?\s+to\s+everyone|for\s+everyone|for\s+the\s+(?:whole\s+)?team)/i
      )?.[0],
    };
  }

  if (
    giverId &&
    (/^(?:i\s+will|i\s+should|i\s+need\s+to|i'?ll|me\s*[:\-])/i.test(trimmed) ||
      /\bassign(?:ed)?\s+to\s+(?:me|myself)\b/i.test(trimmed))
  ) {
    const giver = members.find((m) => m.id === giverId);
    if (giver) {
      return {
        assignedTo: giver.id,
        label: cleanMemberName(giver),
        confidence: 'matched',
      };
    }
  }

  // Build candidate tokens per member: full name first, then unique first names (>= 2 chars)
  const firstNameCounts = new Map<string, number>();
  for (const m of members) {
    const first = cleanMemberName(m).split(/\s+/)[0]?.toLowerCase();
    if (first && first.length >= 2) {
      firstNameCounts.set(first, (firstNameCounts.get(first) ?? 0) + 1);
    }
  }

  const candidates: Array<{ member: Profile; token: string; isFull: boolean }> = [];
  for (const m of members) {
    const full = cleanMemberName(m);
    if (full.length >= 2) {
      candidates.push({ member: m, token: full, isFull: true });
    }
    const first = full.split(/\s+/)[0];
    if (
      first &&
      first.length >= 2 &&
      first.toLowerCase() !== full.toLowerCase() &&
      firstNameCounts.get(first.toLowerCase()) === 1
    ) {
      candidates.push({ member: m, token: first, isFull: false });
    }
  }

  // Sort longest token first so full name wins over first name
  candidates.sort((a, b) => b.token.length - a.token.length);

  for (const { member, token } of candidates) {
    const escaped = escapeRegExp(token);

    // Leading pattern: "Alice: ...", "@Alice ...", "Alice - ...", "Alice should/needs to/will/must ..."
    const leadingRe = new RegExp(
      `^(?:assign(?:ed)?\\s+to\\s+)?@?${escaped}(?:\\s*[:\\-\\]]|\\s+(?:needs?\\s+to|has\\s+to|should|must|will|can|is\\s+to|to)\\b)`,
      'i'
    );
    const leadingHit = trimmed.match(leadingRe);
    if (leadingHit) {
      return {
        assignedTo: member.id,
        label: cleanMemberName(member),
        confidence: 'matched',
        matchedText: leadingHit[0],
      };
    }

    // Trailing or prepositional pattern: "... for Alice", "... assigned to Alice", "... (Alice)"
    const prepRe = new RegExp(
      `(?:\\((?:@?${escaped})\\)|\\b(?:assign(?:ed)?\\s+to|for|by)\\s+@?${escaped}\\b|\\s+@${escaped}\\b)`,
      'i'
    );
    const prepHit = trimmed.match(prepRe);
    if (prepHit) {
      return {
        assignedTo: member.id,
        label: cleanMemberName(member),
        confidence: 'matched',
        matchedText: prepHit[0],
      };
    }
  }

  return null;
}

function cleanAndSummarizeTitle(
  clause: string,
  matchedText?: string
): string {
  let text = clause.trim().replace(LIST_PREFIX_RE, '');

  text = stripAllPreambles(text);
  text = stripDateTokens(text).trim();

  if (matchedText) {
    const exactEscaped = escapeRegExp(matchedText.trim());
    text = text.replace(new RegExp(`^${exactEscaped}\\s*`, 'i'), '');
    text = text.replace(new RegExp(`\\s*${exactEscaped}\\s*$`, 'i'), '');
  }

  text = text.replace(/^assign(?:ed)?\s+to\s+everyone\s*[:\-]?\s*/i, '');
  text = text.replace(/^(?:everyone|everybody|team)\s*(?:[:\-]|should|must|will|needs?\s+to|to)\s*/i, '');
  text = text.replace(/^(?:i\s+will|i\s+should|i\s+need\s+to|i'?ll)\s*/i, '');

  // Apply verb prefix cleanup twice to peel stacked conversational filler
  for (let pass = 0; pass < 2; pass++) {
    for (const re of FILLER_VERB_PREFIXES) {
      text = text.replace(re, '').trim();
    }
  }

  text = text
    .replace(/^[:,;\-\s]+/, '')
    .replace(/[.;,\s]+$/, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (!text) return '';

  // Condense ultra-long descriptions to concise task titles cleanly on word boundaries
  if (text.length > 110) {
    const cut = text.slice(0, 107);
    const lastSpace = cut.lastIndexOf(' ');
    text = `${(lastSpace > 60 ? cut.slice(0, lastSpace) : cut).trim()}...`;
  }

  return text.charAt(0).toUpperCase() + text.slice(1);
}

function splitLineIntoActionClauses(
  line: string,
  members: Profile[],
  giverId?: string | null
): Array<{ clause: string; inheritedAssignee: AssigneeMatch | null }> {
  const cleanedLine = line.trim().replace(LIST_PREFIX_RE, '');
  if (!cleanedLine) return [];

  const withoutPreamble = stripAllPreambles(cleanedLine);
  if (!withoutPreamble) return [];

  // Split by sentence boundaries or semicolons first (protecting decimals like 1.5 and emails)
  const primarySegments = withoutPreamble
    .split(/(?:;|\.(?=\s|$))/)
    .map((s) => s.trim())
    .filter(Boolean);

  const results: Array<{ clause: string; inheritedAssignee: AssigneeMatch | null }> = [];

  for (const seg of primarySegments) {
    const segAssignee = findAssigneeInClause(seg, members, giverId);

    // Split compound clauses like "Alice inspects shelves and Bob prepares billing"
    // or "and also update inventory"
    const subParts = seg
      .split(/\s*(?:,\s*(?=then\b)|\band\s+also\b|\bthen\b|,\s+and\s+|\s+and\s+)\s*/i)
      .map((s) => s.trim())
      .filter(Boolean);

    if (subParts.length <= 1) {
      results.push({ clause: seg, inheritedAssignee: segAssignee });
      continue;
    }

    // Re-combine parts that don't have their own verb phrase (e.g. "check A and B" stays together
    // unless a second assignee appears or there are >= 3 distinct multi-word action phrases)
    let activeInherited = segAssignee;
    for (let i = 0; i < subParts.length; i++) {
      const part = subParts[i];
      const partAssignee = findAssigneeInClause(part, members, giverId);
      const nextPart = subParts[i + 1];
      const partWords = part.split(/\s+/).length;

      // If this part is a tiny noun fragment without an assignee while inside a 2-part list like
      // "Inspect floor inventory and fire exits", merge them back so we don't turn "Fire exits" into its own task
      if (
        nextPart &&
        !findAssigneeInClause(nextPart, members, giverId) &&
        nextPart.split(/\s+/).length <= 2
      ) {
        results.push({
          clause: `${part} and ${nextPart}`,
          inheritedAssignee: partAssignee ?? activeInherited,
        });
        i += 1;
        continue;
      }

      if (partWords <= 1 && results.length > 0 && !partAssignee) {
        const prev = results[results.length - 1];
        prev.clause = `${prev.clause} and ${part}`;
        continue;
      }

      if (partAssignee) {
        activeInherited = partAssignee;
      }
      results.push({
        clause: part,
        inheritedAssignee: partAssignee ?? activeInherited,
      });
    }
  }

  return results;
}

/**
 * Summarizes a raw multi-line or paragraph task brief into concise, assignable tasks
 * with detected assignees and a total summary ready for confirmation by the task giver.
 */
export function summarizeAndPlanTasks({
  rawText,
  members,
  defaultDate,
  defaultAssigneeId = null,
  giverId = null,
}: SummarizeTaskInput): SummarizedTaskPlan {
  const trimmedRaw = (rawText || '').trim();
  const sourceWordCount = trimmedRaw ? trimmedRaw.split(/\s+/).length : 0;

  if (!trimmedRaw) {
    return {
      overview: 'No task description provided yet.',
      totalTasks: 0,
      sourceWordCount: 0,
      needsReviewCount: 0,
      breakdown: [],
      items: [],
    };
  }

  const lines = trimmedRaw
    .split(/\r?\n+/)
    .map((l) => l.trim())
    .filter(Boolean);

  const items: SummarizedTaskItem[] = [];
  const seenKeys = new Set<string>();
  const defaultMember = defaultAssigneeId
    ? members.find((m) => m.id === defaultAssigneeId) ?? null
    : null;

  let seq = 1;
  for (const line of lines) {
    const lineDate = detectDateInClause(line, defaultDate);
    const clauses = splitLineIntoActionClauses(line, members, giverId);

    for (const { clause, inheritedAssignee } of clauses) {
      const clauseAssignee =
        findAssigneeInClause(clause, members, giverId) ?? inheritedAssignee;
      const clauseDate = detectDateInClause(clause, lineDate, defaultDate);
      const summarizedTitle = cleanAndSummarizeTitle(
        clause,
        clauseAssignee?.matchedText
      );

      if (!summarizedTitle || summarizedTitle.length < 2) continue;

      let assignedTo: string | null = defaultAssigneeId ?? null;
      let assignedLabel = defaultMember
        ? cleanMemberName(defaultMember)
        : 'Everyone';
      let matchConfidence: AssigneeMatchConfidence = defaultAssigneeId
        ? 'default'
        : 'needs_review';

      if (clauseAssignee) {
        assignedTo = clauseAssignee.assignedTo;
        assignedLabel = clauseAssignee.label;
        matchConfidence = clauseAssignee.confidence;
      }

      const dedupKey = `${clauseDate}::${assignedTo ?? 'all'}::${summarizedTitle.toLowerCase()}`;
      if (seenKeys.has(dedupKey)) continue;
      seenKeys.add(dedupKey);

      items.push({
        localId: `draft-${seq++}`,
        title: summarizedTitle,
        sourceText: clause.trim(),
        assignedTo,
        assignedLabel,
        matchConfidence,
        date: clauseDate,
        included: true,
      });
    }
  }

  return rebuildTaskSummary(items, sourceWordCount);
}

/**
 * Recomputes total summary counts and breakdown whenever the task giver edits or toggles draft items.
 */
export function rebuildTaskSummary(
  items: SummarizedTaskItem[],
  sourceWordCount: number = 0
): SummarizedTaskPlan {
  const includedItems = items.filter((i) => i.included && i.title.trim().length > 0);
  const countMap = new Map<string, AssigneeBreakdownEntry>();
  let needsReviewCount = 0;

  for (const item of includedItems) {
    if (item.matchConfidence === 'needs_review') {
      needsReviewCount += 1;
    }
    const key = item.assignedTo ?? '__everyone__';
    const existing = countMap.get(key);
    if (existing) {
      existing.count += 1;
    } else {
      countMap.set(key, {
        assignedTo: item.assignedTo,
        name: item.assignedLabel || 'Everyone',
        count: 1,
      });
    }
  }

  const breakdown = Array.from(countMap.values()).sort((a, b) => b.count - a.count);
  const uniqueDates = Array.from(new Set(includedItems.map((i) => i.date))).sort();

  let overview = 'No active tasks selected.';
  if (includedItems.length > 0) {
    const whoSummary = breakdown.map((b) => `${b.name} (${b.count})`).join(', ');
    const datePart =
      uniqueDates.length === 1
        ? `for ${formatISTDisplayDate(uniqueDates[0])}`
        : `across ${uniqueDates.length} dates`;
    overview = `Summarized ${includedItems.length} ${
      includedItems.length === 1 ? 'task' : 'tasks'
    } ${datePart}: ${whoSummary}.`;
  }

  return {
    overview,
    totalTasks: includedItems.length,
    sourceWordCount,
    needsReviewCount,
    breakdown,
    items,
  };
}

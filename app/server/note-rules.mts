// Handover note severities and the per-task note counts shown on a collapsed handover card.
import { isRecord } from './domain-types.mts';

export const noteSeverities = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'];
/** Count keys: the four severities, plus UNRATED for notes stored before severities existed. */
const countKeys = [...noteSeverities, 'UNRATED'];

/** Stored note counts, keeping only known keys with whole, non-negative counts. */
export function noteCountsOf(value: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (!isRecord(value)) return out;
  for (const k of countKeys) {
    const n = value[k];
    if (typeof n === 'number' && Number.isInteger(n) && n > 0) out[k] = n;
  }
  return out;
}

/**
 * Counts from a task's notes grouped by stored severity: used for a task from before counts were
 * kept. A note stored without a known severity counts as UNRATED, never as a guessed level.
 */
export function noteCountsFromGroups(rows: { _id: unknown; n: number }[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const r of rows) {
    const key = typeof r._id === 'string' && noteSeverities.includes(r._id) ? r._id : 'UNRATED';
    counts[key] = (counts[key] ?? 0) + r.n;
  }
  return counts;
}

/** The Task DTO's note summary: a total and the count at each level, zeros included. */
export function noteSummary(value: unknown) {
  const counts = noteCountsOf(value);
  const by = (k: string) => counts[k] ?? 0;
  return {
    total: countKeys.reduce((sum, k) => sum + by(k), 0),
    LOW: by('LOW'),
    MEDIUM: by('MEDIUM'),
    HIGH: by('HIGH'),
    CRITICAL: by('CRITICAL'),
    UNRATED: by('UNRATED'),
  };
}

import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { detectLang } from '../collection/lang.js';
import { loadPersona } from '../persona/load.js';
import { prefilter, recordDiscard } from '../prefilter/prefilter.js';
import { findJobId, upsertJob } from './dedup.js';

const SOURCE_ID = 'manual';

export function ensureManualSource(db: DatabaseSync): void {
  db.prepare(
    `INSERT OR IGNORE INTO source (id, kind, enabled, min_interval_seconds)
      VALUES (?, 'manual', 1, 0)`,
  ).run(SOURCE_ID);
}

/**
 * Saves a job typed by the user, with the same dedup and pre-filter as the
 * collected ones. Throws `PersonaValidationError` for a new job when the
 * persona cannot be loaded.
 */
export async function createManualJob(
  db: DatabaseSync,
  {
    dataDir,
    now,
    job: input,
    description = null,
  }: {
    dataDir: string;
    now: string;
    job: {
      url: string;
      title: string;
      company: string;
      location?: string | null;
    };
    description?: string | null;
  },
): Promise<{ id: number; created: boolean; discard_reason: string | null }> {
  const job = {
    ...input,
    location: input.location ?? null,
    sourceId: SOURCE_ID,
  };
  ensureManualSource(db);
  // A known job only moves last_seen: no pre-filter.
  if (findJobId(db, job) !== null) {
    return { ...upsertJob(db, job, now), discard_reason: null };
  }
  const { data } = await loadPersona(join(dataDir, 'persona'));
  const reason = prefilter(data.preferences)(job);
  const result = upsertJob(db, job, now, {
    description,
    lang: detectLang(`${job.title} ${description ?? ''}`),
  });
  if (!result.created || !reason) return { ...result, discard_reason: null };
  recordDiscard(db, result.id, reason);
  return { ...result, discard_reason: reason };
}

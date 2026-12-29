import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { llmStatus, type LlmClient } from '../llm/client.js';
import { hasConsent } from '../llm/privacy.js';
import { loadPersona } from '../persona/load.js';
import type { Config } from '../server/config.js';
import { scoreJob, type MatchDeps, type MatchJob } from './engine.js';

export class EstimateChangedError extends Error {
  override name = 'EstimateChangedError';
}

export class ReprocessBusyError extends Error {
  override name = 'ReprocessBusyError';
}

export interface ReprocessSummary {
  matched: number;
  skipped: number;
  failed: number;
  stoppedBy?: string;
}

/** Jobs past `new`, not discarded by the pre-filter, with only stale matches. */
export function staleTargets(db: DatabaseSync): MatchJob[] {
  return db
    .prepare(
      `SELECT id, status, title, company, location, description, source_id,
          discard_reason
        FROM job
        WHERE status <> 'new' AND discard_reason IS NULL
          AND EXISTS (SELECT 1 FROM job_match WHERE job_id = job.id)
          AND NOT EXISTS
            (SELECT 1 FROM job_match WHERE job_id = job.id AND stale = 0)
        ORDER BY id`,
    )
    .all() as unknown as MatchJob[];
}

/** `calls` is a ceiling: a job without a description spends none. */
export function estimateReprocess(
  db: DatabaseSync,
  llmConfig: Config['llm'],
  now = () => new Date(),
) {
  const { n } = db
    .prepare('SELECT COUNT(*) AS n FROM llm_call WHERE day = ?')
    .get(now().toISOString().slice(0, 10)) as { n: number };
  return {
    calls: staleTargets(db).length,
    remaining: Math.max(0, llmConfig.dailyCallLimit - n),
    consent: hasConsent(db, llmConfig),
    configured: llmStatus(llmConfig).configured,
  };
}

// ponytail: in-process lock, a second process would need one in the database.
let running = false;

/** Scores the stale jobs one by one and stops at the first error. */
export async function reprocessStale(
  db: DatabaseSync,
  {
    dataDir,
    ...deps
  }: Omit<MatchDeps, 'llm' | 'describe'> & { llm: LlmClient },
  expectedCalls: number,
): Promise<ReprocessSummary> {
  if (running) throw new ReprocessBusyError('A reprocess is already running');
  const targets = staleTargets(db);
  if (targets.length !== expectedCalls) {
    throw new EstimateChangedError('The number of outdated matches changed');
  }
  running = true;
  const summary: ReprocessSummary = { matched: 0, skipped: 0, failed: 0 };
  try {
    for (const job of targets) {
      // Loaded per job: the persona may be saved while this runs.
      const persona = await loadPersona(join(dataDir, 'persona'));
      const outcome = await scoreJob(db, job, deps, persona);
      if (outcome.status === 'matched') summary.matched++;
      else if (outcome.reason === 'no-description') summary.skipped++;
      else {
        summary.stoppedBy = outcome.reason;
        break;
      }
    }
  } catch (error) {
    summary.failed++;
    summary.stoppedBy = error instanceof Error ? error.message : String(error);
  } finally {
    running = false;
  }
  return summary;
}

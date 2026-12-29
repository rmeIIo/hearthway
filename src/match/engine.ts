import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { transition } from '../funnel/stages.js';
import { LlmConsentError, type LlmClient } from '../llm/client.js';
import { personaForPrompt } from '../persona/context.js';
import { loadPersona, type LoadedPersona } from '../persona/load.js';
import { buildMatchPrompt, PROMPT_VERSION } from './prompt.js';
import { MatchResultSchema, type MatchResult } from './schema.js';
import { finalScore } from './score.js';

export interface MatchJob {
  id: number;
  status: string;
  title: string;
  company: string;
  location: string | null;
  description: string | null;
  source_id: string | null;
  discard_reason: string | null;
}

export type MatchOutcome =
  | { status: 'matched' | 'reused'; score: number }
  | {
      status: 'skipped';
      reason: 'not-new' | 'no-provider' | 'no-description' | 'no-consent';
    };

export interface MatchDeps {
  dataDir: string;
  llm: LlmClient | null;
  model: string;
  gapCeiling: number;
  describe?: (job: MatchJob) => Promise<string | null>;
  now?: () => Date;
}

export type MatchSettings = Pick<MatchDeps, 'llm' | 'model' | 'gapCeiling'>;

/** Marks every match made with another persona as stale; returns how many. */
// ponytail: one short statement with no lock of its own, use BEGIN IMMEDIATE if
// writes become concurrent. Known limit: a matchJob running during a persona
// save still holds the old hash, so it stores it as fresh and marks the newer
// matches stale. Reread the hash before inserting to fix that.
export function markStale(db: DatabaseSync, personaHash: string): number {
  return Number(
    db
      .prepare(
        'UPDATE job_match SET stale = 1 WHERE persona_hash <> ? AND stale = 0',
      )
      .run(personaHash).changes,
  );
}

/**
 * Scores a new, pre-filtered job against the persona and moves it to triaged.
 * Errors from `describe` and from the LLM (except missing consent) reach the
 * caller, and the job stays new.
 */
export async function matchJob(
  db: DatabaseSync,
  jobId: number,
  {
    dataDir,
    llm,
    model,
    gapCeiling,
    describe,
    now = () => new Date(),
  }: MatchDeps,
): Promise<MatchOutcome> {
  const load = () =>
    db
      .prepare(
        `SELECT id, status, title, company, location, description, source_id,
          discard_reason FROM job WHERE id = ?`,
      )
      .get(jobId) as unknown as MatchJob | undefined;
  const job = load();
  if (!job || job.status !== 'new' || job.discard_reason !== null) {
    return { status: 'skipped', reason: 'not-new' };
  }
  if (!llm) return { status: 'skipped', reason: 'no-provider' };
  const persona = await loadPersona(join(dataDir, 'persona'));
  const { personaVersion } = persona;

  // ponytail: match insert and stage change are two writes; a crash between
  // them is repaired by the cache hit on the next run.
  const triage = (score: number) => {
    // Read again: the user may have moved the job while the LLM was working.
    if (load()?.status !== 'new') return;
    transition(db, jobId, 'triaged', {
      actor: 'system',
      note: `match ${score}`,
      now,
    });
  };

  const cached = db
    .prepare(
      `SELECT score FROM job_match WHERE job_id = ? AND persona_hash = ?
        AND prompt_version = ? AND model = ? AND stale = 0
        ORDER BY id DESC LIMIT 1`,
    )
    .get(jobId, personaVersion, PROMPT_VERSION, model);
  if (cached) {
    const score = Number(cached.score);
    triage(score);
    return { status: 'reused', score };
  }

  const outcome = await scoreJob(
    db,
    job,
    { llm, model, gapCeiling, describe, now },
    persona,
  );
  if (outcome.status === 'matched') triage(outcome.score);
  return outcome;
}

/**
 * One LLM call that stores a fresh match for the job. Never touches the job
 * stage; the caller decides which jobs to score.
 */
export async function scoreJob(
  db: DatabaseSync,
  job: MatchJob,
  {
    llm,
    model,
    gapCeiling,
    describe,
    now = () => new Date(),
  }: Omit<MatchDeps, 'dataDir' | 'llm'> & { llm: LlmClient },
  { data, personaVersion }: LoadedPersona,
): Promise<
  | { status: 'matched'; score: number }
  | { status: 'skipped'; reason: 'no-description' | 'no-consent' }
> {
  let { description } = job;
  if (!description?.trim() && describe) {
    description = await describe(job);
    if (description?.trim()) {
      db.prepare('UPDATE job SET description = ? WHERE id = ?').run(
        description,
        job.id,
      );
    }
  }
  if (!description?.trim()) {
    return { status: 'skipped', reason: 'no-description' };
  }

  let result: MatchResult;
  try {
    result = await llm.complete({
      purpose: 'match',
      ...buildMatchPrompt(personaForPrompt(data), { ...job, description }),
      schema: MatchResultSchema,
    });
  } catch (error) {
    if (!(error instanceof LlmConsentError)) throw error;
    return { status: 'skipped', reason: 'no-consent' };
  }

  const { score, breakdown } = finalScore({
    weights: data.preferences.weights,
    criteria: result.criteria,
    gaps: result.gaps,
    ceiling: gapCeiling,
  });
  const at = now().toISOString();
  db.prepare(
    'INSERT OR IGNORE INTO persona_version (hash, loaded_at) VALUES (?, ?)',
  ).run(personaVersion, at);
  markStale(db, personaVersion);
  db.prepare(
    `INSERT INTO job_match (job_id, persona_hash, score, breakdown_json,
      gaps_json, model, prompt_version, created_at, stale)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0)`,
  ).run(
    job.id,
    personaVersion,
    score,
    JSON.stringify(breakdown),
    JSON.stringify(result.gaps),
    model,
    PROMPT_VERSION,
    at,
  );
  return { status: 'matched', score };
}

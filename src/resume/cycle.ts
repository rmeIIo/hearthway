import type { DatabaseSync } from 'node:sqlite';
import type { Issue } from '../../rules/types.js';
import { transition } from '../funnel/stages.js';
import {
  generateResume,
  type ResumeDeps,
  type ResumeOutcome,
} from './generate.js';

export type CycleOutcome =
  | Extract<ResumeOutcome, { status: 'skipped' }>
  | { status: 'ready'; resumeId: number; moved: boolean }
  | { status: 'blocked'; resumeId: number; reasons: Issue[] };

/** The stored issues of one attempt: the record of why it was rejected. */
function storedIssues(db: DatabaseSync, resumeId: number): Issue[] {
  return db
    .prepare(
      `SELECT rule_id, detail FROM validation_result
        WHERE resume_id = ? AND passed = 0 ORDER BY rowid`,
    )
    .all(resumeId)
    .flatMap((row) =>
      (JSON.parse(String(row.detail)) as string[]).map((message) => ({
        rule: String(row.rule_id),
        message,
      })),
    );
}

/**
 * Generates a resume and, if the rules reject it, retries once with the errors.
 * Ends ready for review (the job moves to resume_ready) or blocked.
 */
export async function runResumeCycle(
  db: DatabaseSync,
  jobId: number,
  deps: Omit<ResumeDeps, 'feedback'>,
): Promise<CycleOutcome> {
  // ponytail: the state write and the stage move are two writes, so a crash
  // between them leaves the resume ready and the job triaged. A re-run repairs
  // nothing automatically.
  const setState = (resumeId: number, state: string) => {
    db.prepare('UPDATE resume SET state = ? WHERE id = ?').run(state, resumeId);
  };
  const ready = (resumeId: number): CycleOutcome => {
    setState(resumeId, 'ready for review');
    // Read again: the user may have moved the job while the LLM was working.
    const job = db.prepare('SELECT status FROM job WHERE id = ?').get(jobId);
    const moved = job?.status === 'triaged';
    if (moved) {
      transition(db, jobId, 'resume_ready', {
        actor: 'system',
        note: 'resume validated',
        now: deps.now,
      });
    }
    return { status: 'ready', resumeId, moved };
  };

  const first = await generateResume(db, jobId, deps);
  if (first.status === 'skipped') return first;
  if (first.validation.ok) return ready(first.resumeId);
  setState(first.resumeId, 'rejected');

  const retry = await generateResume(db, jobId, {
    ...deps,
    feedback: storedIssues(db, first.resumeId),
  });
  if (retry.status === 'skipped') return retry;
  if (retry.validation.ok) return ready(retry.resumeId);
  setState(retry.resumeId, 'blocked');
  return {
    status: 'blocked',
    resumeId: retry.resumeId,
    reasons: retry.validation.issues,
  };
}

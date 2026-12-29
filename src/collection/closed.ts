import type { DatabaseSync } from 'node:sqlite';
import { transition, type Stage } from '../funnel/stages.js';

export const MISSED_RUNS_LIMIT = 3;

/**
 * Applies one successful run of a source to its jobs (BR-20). `seen` holds the
 * ids any search profile got back. Must not be called inside a transaction.
 */
export function reconcileSource(
  db: DatabaseSync,
  {
    sourceId,
    seen,
    now,
  }: { sourceId: string; seen: Set<number>; now?: () => Date },
) {
  const reset = db.prepare(
    'UPDATE job SET missed_runs = 0 WHERE id = ? AND missed_runs <> 0',
  );
  for (const id of seen) reset.run(id);

  const open = db
    .prepare(
      `SELECT id FROM job
        WHERE source_id = ? AND status IN ('new', 'triaged')`,
    )
    .all(sourceId);
  const miss = db.prepare(
    `UPDATE job SET missed_runs = missed_runs + 1 WHERE id = ?
      RETURNING missed_runs`,
  );
  for (const row of open) {
    const id = Number(row.id);
    if (seen.has(id)) continue;
    if (Number(miss.get(id)?.missed_runs) >= MISSED_RUNS_LIMIT) {
      transition(db, id, 'possibly_closed', {
        actor: 'system',
        note: `missing from source for ${MISSED_RUNS_LIMIT} runs`,
        now,
      });
    }
  }

  const closedFrom = db.prepare(
    `SELECT from_stage FROM stage_event
      JOIN job ON job.id = stage_event.job_id
      WHERE job.id = ? AND job.status = 'possibly_closed'
        AND to_stage = 'possibly_closed'
      ORDER BY stage_event.id DESC LIMIT 1`,
  );
  for (const id of seen) {
    const event = closedFrom.get(id);
    if (!event) continue;
    transition(db, id, event.from_stage as Stage, {
      actor: 'system',
      note: 'reappeared',
      now,
    });
  }
}

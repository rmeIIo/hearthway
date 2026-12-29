import type { DatabaseSync } from 'node:sqlite';

export const STAGES = [
  'new',
  'triaged',
  'resume_ready',
  'applied',
  'interview',
  'offer',
  'discarded',
  'rejected',
  'possibly_closed',
] as const;

export type Stage = (typeof STAGES)[number];
export type Actor = 'user' | 'system';

// SRD diagram 2.3, plus one step back along the main path (BR-19).
const EDGES: readonly { from: Stage; to: Stage; by: readonly Actor[] }[] = [
  { from: 'new', to: 'triaged', by: ['system'] },
  { from: 'triaged', to: 'resume_ready', by: ['system'] },
  { from: 'resume_ready', to: 'applied', by: ['user'] },
  { from: 'applied', to: 'interview', by: ['user'] },
  { from: 'interview', to: 'offer', by: ['user'] },

  { from: 'new', to: 'discarded', by: ['system', 'user'] },
  { from: 'triaged', to: 'discarded', by: ['user'] },
  { from: 'applied', to: 'rejected', by: ['user'] },
  { from: 'interview', to: 'rejected', by: ['user'] },

  { from: 'new', to: 'possibly_closed', by: ['system'] },
  { from: 'triaged', to: 'possibly_closed', by: ['system'] },
  // BR-20: a job that reappears goes back to where it was, `new` included.
  { from: 'possibly_closed', to: 'new', by: ['system'] },
  { from: 'possibly_closed', to: 'triaged', by: ['system'] },
  { from: 'possibly_closed', to: 'discarded', by: ['user'] },

  // Going back
  { from: 'triaged', to: 'new', by: ['user'] },
  { from: 'resume_ready', to: 'triaged', by: ['user'] },
  { from: 'applied', to: 'resume_ready', by: ['user'] },
  { from: 'interview', to: 'applied', by: ['user'] },
  { from: 'offer', to: 'interview', by: ['user'] },
  { from: 'rejected', to: 'applied', by: ['user'] },
  { from: 'rejected', to: 'interview', by: ['user'] },
];

export function canTransition(from: Stage, to: Stage, actor: Actor): boolean {
  return EDGES.some(
    (e) => e.from === from && e.to === to && e.by.includes(actor),
  );
}

export class InvalidTransitionError extends Error {
  constructor(
    readonly from: Stage,
    readonly to: Stage,
    readonly actor: Actor,
  ) {
    super(`${actor} cannot move a job from ${from} to ${to}`);
    this.name = 'InvalidTransitionError';
  }
}

export function transition(
  db: DatabaseSync,
  jobId: number,
  to: Stage,
  {
    actor,
    note,
    now = () => new Date(),
  }: { actor: Actor; note?: string; now?: () => Date },
): { from: Stage; to: Stage; at: string } {
  db.exec('BEGIN');
  try {
    const job = db.prepare('SELECT status FROM job WHERE id = ?').get(jobId);
    if (!job) throw new Error(`job ${jobId} not found`);
    const from = job.status as Stage;
    if (!canTransition(from, to, actor)) {
      throw new InvalidTransitionError(from, to, actor);
    }
    const at = now().toISOString();
    db.prepare('UPDATE job SET status = ? WHERE id = ?').run(to, jobId);
    db.prepare(
      `INSERT INTO stage_event (job_id, from_stage, to_stage, note, at)
        VALUES (?, ?, ?, ?, ?)`,
    ).run(jobId, from, to, note ?? null, at);
    db.exec('COMMIT');
    return { from, to, at };
  } catch (error) {
    // SQLite may already have rolled back on its own.
    try {
      db.exec('ROLLBACK');
    } catch {
      // keep the original error
    }
    throw error;
  }
}

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { runMigrations } from '../db/migrate.js';
import { openDatabase } from '../db/open.js';
import {
  canTransition,
  InvalidTransitionError,
  STAGES,
  transition,
  type Stage,
} from './stages.js';

// Every accepted [from, to, actor]; anything not listed must be refused.
const allowed = [
  // Diagram 2.3
  'new triaged system',
  'triaged resume_ready system',
  'resume_ready applied user',
  'applied interview user',
  'interview offer user',
  'new discarded system',
  'new discarded user',
  'triaged discarded user',
  'applied rejected user',
  'interview rejected user',
  'new possibly_closed system',
  'triaged possibly_closed system',
  'possibly_closed new system',
  'possibly_closed triaged system',
  'possibly_closed discarded user',
  // Going back
  'triaged new user',
  'resume_ready triaged user',
  'applied resume_ready user',
  'interview applied user',
  'offer interview user',
  'rejected applied user',
  'rejected interview user',
];

test('accepts exactly the listed transitions, per actor', () => {
  const accepted = STAGES.flatMap((from) =>
    STAGES.flatMap((to) =>
      (['user', 'system'] as const)
        .filter((actor) => canTransition(from, to, actor))
        .map((actor) => `${from} ${to} ${actor}`),
    ),
  );
  expect(accepted.sort()).toEqual([...allowed].sort());
});

test('refuses an unknown stage', () => {
  expect(canTransition('nope' as Stage, 'triaged', 'system')).toBe(false);
  expect(canTransition('new', 'nope' as Stage, 'user')).toBe(false);
});

test('InvalidTransitionError carries from, to and actor', () => {
  expect(new InvalidTransitionError('new', 'interview', 'user')).toMatchObject({
    from: 'new',
    to: 'interview',
    actor: 'user',
  });
});

describe('transition', () => {
  let root: string;
  let db: DatabaseSync;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'hw-stages-'));
    db = openDatabase(root);
    runMigrations(db, root, undefined, () => {});
  });

  afterEach(() => {
    db.close();
    rmSync(root, { recursive: true, force: true });
  });

  const insertJob = (status: Stage) =>
    Number(
      db.prepare('INSERT INTO job (status) VALUES (?)').run(status)
        .lastInsertRowid,
    );
  const status = (id: number) =>
    db.prepare('SELECT status FROM job WHERE id = ?').get(id)?.status;
  const events = () =>
    db
      .prepare(
        'SELECT job_id, from_stage, to_stage, note, at FROM stage_event ORDER BY id',
      )
      .all()
      .map((row) => ({ ...row }));
  const now = () => new Date('2026-01-02T03:04:05.000Z');

  test('updates the status and records the event', () => {
    const id = insertJob('resume_ready');
    const result = transition(db, id, 'applied', {
      actor: 'user',
      note: 'via site',
      now,
    });
    const at = '2026-01-02T03:04:05.000Z';
    expect(result).toEqual({ from: 'resume_ready', to: 'applied', at });
    expect(status(id)).toBe('applied');
    expect(events()).toEqual([
      {
        job_id: id,
        from_stage: 'resume_ready',
        to_stage: 'applied',
        note: 'via site',
        at,
      },
    ]);
  });

  test('writes nothing when refused', () => {
    const id = insertJob('new');
    expect(() => transition(db, id, 'interview', { actor: 'user' })).toThrow(
      InvalidTransitionError,
    );
    expect(status(id)).toBe('new');
    expect(events()).toEqual([]);
  });

  test('rolls back the status when the event cannot be written', () => {
    const id = insertJob('new');
    db.exec(`CREATE TRIGGER fail BEFORE INSERT ON stage_event
      BEGIN SELECT RAISE(ABORT, 'boom'); END`);
    expect(() => transition(db, id, 'triaged', { actor: 'system' })).toThrow(
      'boom',
    );
    expect(status(id)).toBe('new');
  });

  test('keeps the history in order, including a step back', () => {
    const id = insertJob('new');
    transition(db, id, 'triaged', { actor: 'system' });
    transition(db, id, 'resume_ready', { actor: 'system' });
    transition(db, id, 'applied', { actor: 'user' });
    transition(db, id, 'interview', { actor: 'user' });
    transition(db, id, 'applied', { actor: 'user' });
    expect(events().map((e) => [e.to_stage, e.note])).toEqual([
      ['triaged', null],
      ['resume_ready', null],
      ['applied', null],
      ['interview', null],
      ['applied', null],
    ]);
  });

  test('throws for a missing job', () => {
    expect(() => transition(db, 99, 'triaged', { actor: 'system' })).toThrow(
      'job 99 not found',
    );
    expect(events()).toEqual([]);
  });
});

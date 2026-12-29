import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { runMigrations } from '../db/migrate.js';
import type { Stage } from '../funnel/stages.js';
import { reconcileSource } from './closed.js';

let db: DatabaseSync;

beforeEach(() => {
  db = new DatabaseSync(':memory:');
  runMigrations(db, '', undefined, () => {});
  db.exec(`INSERT INTO source (id, kind, enabled)
    VALUES ('a', 'connector', 1), ('b', 'connector', 1)`);
});

afterEach(() => db.close());

const insertJob = (status: Stage = 'new', source = 'a') =>
  Number(
    db
      .prepare('INSERT INTO job (status, source_id) VALUES (?, ?)')
      .run(status, source).lastInsertRowid,
  );
const job = (id: number) => ({
  ...db.prepare('SELECT status, missed_runs FROM job WHERE id = ?').get(id),
});
const reconcile = (...seen: number[]) =>
  reconcileSource(db, { sourceId: 'a', seen: new Set(seen) });

test('closes a job on the third run in a row without it', () => {
  const id = insertJob();
  reconcile();
  reconcile();
  expect(job(id)).toEqual({ status: 'new', missed_runs: 2 });
  reconcile();
  expect(job(id)).toMatchObject({ status: 'possibly_closed' });
  expect(
    db.prepare('SELECT from_stage, to_stage, note FROM stage_event').all(),
  ).toMatchObject([
    {
      from_stage: 'new',
      to_stage: 'possibly_closed',
      note: 'missing from source for 3 runs',
    },
  ]);
});

test('starts over when the job is seen', () => {
  const id = insertJob();
  reconcile();
  reconcile();
  reconcile(id);
  expect(job(id)).toEqual({ status: 'new', missed_runs: 0 });
  reconcile();
  reconcile();
  expect(job(id)).toEqual({ status: 'new', missed_runs: 2 });
});

test.each(['new', 'triaged'] as const)(
  'returns a reappearing job to %s',
  (stage) => {
    const id = insertJob(stage);
    for (let i = 0; i < 3; i++) reconcile();
    reconcile(id);
    expect(job(id)).toEqual({ status: stage, missed_runs: 0 });
  },
);

test.each([
  'resume_ready',
  'applied',
  'interview',
  'offer',
  'rejected',
  'discarded',
] as const)('never touches a job in %s', (stage) => {
  const id = insertJob(stage);
  for (let i = 0; i < 4; i++) reconcile();
  reconcile(id);
  expect(job(id)).toEqual({ status: stage, missed_runs: 0 });
});

test('leaves the jobs of other sources alone', () => {
  const id = insertJob('new', 'b');
  for (let i = 0; i < 3; i++) reconcile();
  expect(job(id)).toEqual({ status: 'new', missed_runs: 0 });
});

import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { runMigrations } from '../db/migrate.js';
import { openDatabase } from '../db/open.js';
import { STAGES } from '../funnel/stages.js';
import { createServer } from './index.js';

let root: string;
let db: DatabaseSync;
let server: ReturnType<typeof createServer>;
let url: string;

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'hw-jobs-'));
  db = openDatabase(root);
  runMigrations(db, root, undefined, () => {});
  db.exec(`INSERT INTO source (id, kind, enabled)
    VALUES ('linkedin', 'html', 1), ('manual', 'manual', 1)`);
  server = createServer({ db, matchThreshold: 80 });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  url = `http://127.0.0.1:${port}/api/jobs`;
});

afterEach(async () => {
  server.close();
  await once(server, 'close');
  db.close();
  rmSync(root, { recursive: true, force: true });
});

const insertJob = ({
  status = 'new',
  source = 'linkedin',
  seen = '2026-01-01T00:00:00.000Z',
  reason = null as string | null,
} = {}) =>
  Number(
    db
      .prepare(
        `INSERT INTO job (title, company, location, status, source_id,
          first_seen, discard_reason) VALUES ('Dev', 'Acme', 'Remote', ?, ?, ?, ?)`,
      )
      .run(status, source, seen, reason).lastInsertRowid,
  );

const insertMatch = (jobId: number, score: number, stale = 0) =>
  db
    .prepare('INSERT INTO job_match (job_id, score, stale) VALUES (?, ?, ?)')
    .run(jobId, score, stale);

const list = async (query = '') => {
  const res = await fetch(url + query);
  return { status: res.status, body: await res.json() };
};

const ids = async (query = '') =>
  (await list(query)).body.jobs.map((job: { id: number }) => job.id);

test('returns the jobs with their fields, stages, sources and threshold', async () => {
  const id = insertJob({ status: 'discarded', reason: 'blocklist: Acme' });
  const { status, body } = await list();
  expect(status).toBe(200);
  expect(body).toEqual({
    stages: [...STAGES],
    sources: [
      { id: 'linkedin', kind: 'html', enabled: 1 },
      { id: 'manual', kind: 'manual', enabled: 1 },
    ],
    threshold: 80,
    jobs: [
      {
        id,
        title: 'Dev',
        company: 'Acme',
        location: 'Remote',
        stage: 'discarded',
        source_id: 'linkedin',
        score: null,
        discard_reason: 'blocklist: Acme',
        first_seen: '2026-01-01T00:00:00.000Z',
      },
    ],
  });
});

test('sorts by date then id when there are no scores', async () => {
  const newer = insertJob({ seen: '2026-02-01T00:00:00.000Z' });
  const a = insertJob();
  const b = insertJob();
  expect(await ids()).toEqual([newer, b, a]);
});

test('sorts by score with nulls last, ties by date then id', async () => {
  const none = insertJob({ seen: '2026-03-01T00:00:00.000Z' });
  const low = insertJob();
  const tieOld = insertJob();
  const tieNew = insertJob({ seen: '2026-02-01T00:00:00.000Z' });
  const tieLast = insertJob();
  insertMatch(low, 0);
  for (const id of [tieOld, tieNew, tieLast]) insertMatch(id, 90);
  expect(await ids()).toEqual([tieNew, tieLast, tieOld, low, none]);
});

test('uses the latest match that is not stale', async () => {
  const id = insertJob();
  insertMatch(id, 95);
  insertMatch(id, 40);
  insertMatch(id, 99, 1);
  const onlyStale = insertJob();
  insertMatch(onlyStale, 70, 1);
  const { jobs } = (await list()).body;
  expect(jobs.map((j: { score: number | null }) => j.score)).toEqual([
    40,
    null,
  ]);
});

test('filters by stage and source, alone or together', async () => {
  const a = insertJob();
  const b = insertJob({ status: 'possibly_closed' });
  const c = insertJob({ status: 'possibly_closed', source: 'manual' });
  expect(await ids('?stage=possibly_closed')).toEqual([c, b]);
  // Without a stage, possibly_closed jobs are hidden.
  expect(await ids()).toEqual([a]);
  expect(await ids('?source=linkedin')).toEqual([a]);
  expect(await ids('?source=manual')).toEqual([]);
  expect(await ids('?stage=possibly_closed&source=manual')).toEqual([c]);
  expect(await ids('?stage=offer')).toEqual([]);
});

test.each(['stage', 'source'])('refuses an unknown %s', async (field) => {
  const { status, body } = await list(`?${field}=bogus`);
  expect(status).toBe(400);
  expect(body).toMatchObject({ error: 'validation', fields: [{ field }] });
});

test('returns one job with its latest match that is not stale', async () => {
  const id = insertJob();
  db.prepare(
    `UPDATE job SET description = 'Build.', apply_url = 'https://x.test/1'
      WHERE id = ?`,
  ).run(id);
  const insert = db.prepare(
    `INSERT INTO job_match (job_id, score, breakdown_json, gaps_json, model,
      created_at, stale) VALUES (?, ?, ?, ?, 'm1', '2026-01-02', ?)`,
  );
  const gaps = [{ requirement: 'Go', kind: 'required', reason: 'none' }];
  insert.run(id, 30, '{"capped":false}', '[]', 0);
  insert.run(id, 70, '{"capped":true}', JSON.stringify(gaps), 0);
  insert.run(id, 99, '{}', '[]', 1);
  const { status, body } = await list(`/${id}`);
  expect(status).toBe(200);
  expect(body).toEqual({
    threshold: 80,
    job: {
      id,
      title: 'Dev',
      company: 'Acme',
      location: 'Remote',
      stage: 'new',
      source_id: 'linkedin',
      description: 'Build.',
      apply_url: 'https://x.test/1',
      discard_reason: null,
      first_seen: '2026-01-01T00:00:00.000Z',
    },
    match: {
      score: 70,
      breakdown: { capped: true },
      gaps,
      model: 'm1',
      created_at: '2026-01-02',
    },
  });
});

test('returns a null match when there is none or only a stale one', async () => {
  const unscored = insertJob();
  const stale = insertJob();
  insertMatch(stale, 70, 1);
  for (const id of [unscored, stale]) {
    expect((await list(`/${id}`)).body.match).toBeNull();
  }
});

test.each(['999', 'abc', '0', '-1', '1.5'])(
  'answers 404 for %s',
  async (id) => {
    insertJob();
    expect(await list(`/${id}`)).toEqual({
      status: 404,
      body: { error: 'not_found' },
    });
  },
);

test('does not handle a POST to the detail path', async () => {
  const res = await fetch(`${url}/${insertJob()}`, { method: 'POST' });
  expect(res.status).toBe(404);
  expect(await res.text()).toBe('');
});

test('answers for 1,000 jobs in under 2 s', async () => {
  db.exec('BEGIN');
  for (let i = 0; i < 1000; i++) insertMatch(insertJob(), i % 101);
  db.exec('COMMIT');
  const startedAt = performance.now();
  expect(await ids()).toHaveLength(1000);
  expect(performance.now() - startedAt).toBeLessThan(2000);
});

import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { runMigrations } from '../db/migrate.js';
import { createLlmClient } from '../llm/client.js';
import { recordConsent } from '../llm/privacy.js';
import { createLogger } from '../server/logger.js';
import {
  EstimateChangedError,
  estimateReprocess,
  ReprocessBusyError,
  reprocessStale,
  staleTargets,
} from './reprocess.js';

const fixture = fileURLToPath(
  new URL('../../test/fixtures/persona/valid', import.meta.url),
);
const config = {
  baseUrl: 'http://localhost:11434/v1',
  apiKey: '',
  model: 'm1',
  dailyCallLimit: 10,
};
const criteria = {
  required_skills: 100,
  desired_skills: 100,
  seniority: 100,
  domain: 100,
  location: 100,
};
const ok = async () =>
  Response.json({
    choices: [{ message: { content: JSON.stringify({ criteria, gaps: [] }) } }],
  });

let dataDir: string;
let db: DatabaseSync;

beforeEach(() => {
  dataDir = mkdtempSync(join(tmpdir(), 'hw-reprocess-'));
  cpSync(fixture, join(dataDir, 'persona'), { recursive: true });
  db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  runMigrations(db, dataDir, undefined, () => {});
  db.prepare(
    "INSERT INTO persona_version (hash, loaded_at) VALUES ('old', 'x')",
  ).run();
  recordConsent(db, config);
});

afterEach(() => {
  db.close();
  rmSync(dataDir, { recursive: true, force: true });
});

function insertJob({
  status = 'triaged',
  discard = null as string | null,
  stale = [1],
  description = 'Build.' as string | null,
} = {}) {
  const id = Number(
    db
      .prepare(
        `INSERT INTO job (title, company, description, status, discard_reason)
          VALUES ('Developer', 'Initech', ?, ?, ?)`,
      )
      .run(description, status, discard).lastInsertRowid,
  );
  for (const flag of stale) {
    db.prepare(
      `INSERT INTO job_match (job_id, persona_hash, score, breakdown_json,
        gaps_json, model, prompt_version, created_at, stale)
        VALUES (?, 'old', 1, '{}', '[]', 'm1', 'v', ?, ?)`,
    ).run(id, `t${Math.random()}`, flag);
  }
  return id;
}

const deps = (fetchImpl: typeof fetch = ok, dailyCallLimit = 10) => ({
  dataDir,
  llm: createLlmClient({
    config: { ...config, dailyCallLimit },
    secrets: [],
    db,
    logger: createLogger({ secrets: [], sink: () => {} }),
    fetchImpl,
  })!,
  model: 'm1',
  gapCeiling: 70,
});
const calls = () => db.prepare('SELECT COUNT(*) AS n FROM llm_call').get()!.n;

test('targets only jobs past new with nothing but stale matches', () => {
  const target = insertJob({ stale: [1, 1] });
  insertJob({ status: 'new' });
  insertJob({ discard: 'blocklist' });
  insertJob({ stale: [1, 0] });
  insertJob({ stale: [] });

  expect(staleTargets(db).map((job) => job.id)).toEqual([target]);
  expect(estimateReprocess(db, config)).toEqual({
    calls: 1,
    remaining: 10,
    consent: true,
    configured: true,
  });
  expect(calls()).toBe(0);
});

test('spends the estimated calls without touching the stages', async () => {
  insertJob();
  insertJob({ status: 'applied' });

  expect(await reprocessStale(db, deps(), 2)).toEqual({
    matched: 2,
    skipped: 0,
    failed: 0,
  });
  expect(calls()).toBe(2);
  expect(estimateReprocess(db, config)).toMatchObject({
    calls: 0,
    remaining: 8,
  });
  expect(db.prepare('SELECT status FROM job ORDER BY id').all()).toMatchObject([
    { status: 'triaged' },
    { status: 'applied' },
  ]);
  expect(db.prepare('SELECT * FROM stage_event').all()).toEqual([]);
});

test('skips a job without a description', async () => {
  insertJob({ description: null });

  expect(await reprocessStale(db, deps(), 1)).toMatchObject({ skipped: 1 });
  expect(calls()).toBe(0);
});

test('stops at the daily limit', async () => {
  insertJob();
  insertJob();
  insertJob();

  expect(await reprocessStale(db, deps(ok, 1), 3)).toEqual({
    matched: 1,
    skipped: 0,
    failed: 1,
    stoppedBy: 'Daily LLM call limit of 1 reached',
  });
});

test('stops at the first provider error', async () => {
  insertJob();
  insertJob();
  const fetchImpl = vi.fn<typeof fetch>(
    async () => new Response('', { status: 500 }),
  );

  expect(await reprocessStale(db, deps(fetchImpl), 2)).toMatchObject({
    matched: 0,
    failed: 1,
  });
  expect(fetchImpl).toHaveBeenCalledTimes(1);
});

test('refuses a count that changed', async () => {
  insertJob();

  await expect(reprocessStale(db, deps(), 2)).rejects.toThrow(
    EstimateChangedError,
  );
  expect(calls()).toBe(0);
});

test('runs only once at a time', async () => {
  insertJob();
  const first = reprocessStale(db, deps(), 1);

  await expect(reprocessStale(db, deps(), 1)).rejects.toThrow(
    ReprocessBusyError,
  );
  expect(await first).toMatchObject({ matched: 1 });
  expect(await reprocessStale(db, deps(), 0)).toMatchObject({ matched: 0 });
});

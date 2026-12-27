import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { runMigrations } from '../db/migrate.js';
import { openDatabase } from '../db/open.js';
import { createManualJob } from './manual.js';

const persona = fileURLToPath(
  new URL('../../test/fixtures/persona/valid', import.meta.url),
);

let dataDir: string;
let db: DatabaseSync;

beforeEach(() => {
  dataDir = mkdtempSync(join(tmpdir(), 'hw-manual-'));
  cpSync(persona, join(dataDir, 'persona'), { recursive: true });
  db = openDatabase(dataDir);
  runMigrations(db, dataDir, undefined, () => {});
});

afterEach(() => {
  db.close();
  rmSync(dataDir, { recursive: true, force: true });
});

const job = {
  url: 'https://jobs.example.com/1',
  title: 'Developer',
  company: 'Initech',
};
const create = (changes: Partial<typeof job> = {}) =>
  createManualJob(db, {
    dataDir,
    now: '2026-01-01T00:00:00.000Z',
    job: { ...job, ...changes },
  });
const row = (id: number) =>
  db
    .prepare('SELECT source_id, status, discard_reason FROM job WHERE id = ?')
    .get(id);

test('creates a new job from the manual source', async () => {
  const result = await create();

  expect(result).toMatchObject({ created: true, discard_reason: null });
  expect(row(result.id)).toMatchObject({ source_id: 'manual', status: 'new' });
});

test('does not duplicate by canonical URL or by hash', async () => {
  const { id } = await create();
  const same = { id, created: false, discard_reason: null };

  expect(await create({ url: `${job.url}?utm_source=x` })).toEqual(same);
  expect(await create({ url: 'https://other.example.com/2' })).toEqual(same);
});

test('records why the pre-filter discarded the job', async () => {
  const result = await create({ title: 'Developer Intern' });

  expect(result.discard_reason).toBe('blocklist: intern');
  expect(row(result.id)).toMatchObject({
    status: 'discarded',
    discard_reason: 'blocklist: intern',
  });
});

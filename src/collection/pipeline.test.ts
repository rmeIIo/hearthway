import { cpSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { Connector, JobCandidate } from '../connectors/types.js';
import { runMigrations } from '../db/migrate.js';
import { createSearchProfile } from '../search-profiles/store.js';
import { runCollection } from './pipeline.js';

const fixture = (path: string) =>
  fileURLToPath(new URL(`../../test/fixtures/${path}`, import.meta.url));

// A computed path keeps the fixture outside tsc's rootDir (`src`).
const { connector: fake, FAKE_URL } = (await import(
  fixture('connectors/fake/connector.ts')
)) as { connector: Connector; FAKE_URL: string };
const response = readFileSync(fixture('connectors/fake/response.json'), 'utf8');

const job: JobCandidate = {
  title: 'Backend Developer',
  company: 'Initech',
  location: null,
  apply_url: 'https://jobs.example.com/9',
  description: null,
};

let dataDir: string;
let db: DatabaseSync;
let clock: number;

beforeEach(() => {
  dataDir = mkdtempSync(join(tmpdir(), 'hw-pipeline-'));
  cpSync(fixture('persona/valid'), join(dataDir, 'persona'), {
    recursive: true,
  });
  db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  runMigrations(db, dataDir, undefined, () => {});
  clock = Date.UTC(2026, 0, 1);
});

afterEach(() => {
  db.close();
  rmSync(dataDir, { recursive: true, force: true });
});

const profile = (...source_ids: string[]) =>
  createSearchProfile(db, { keyword: 'developer', source_ids });

const run = (...connectors: Connector[]) =>
  runCollection(db, {
    trigger: 'test',
    dataDir,
    connectors,
    now: () => new Date((clock += 1000)),
    sleep: async () => {},
    fetchText: async (url) => {
      if (url !== FAKE_URL) throw new Error(`unexpected ${url}`);
      return response;
    },
  });

const rows = (table: 'job' | 'run') =>
  db.prepare(`SELECT * FROM ${table} ORDER BY id`).all();

const inline = (changes: Partial<Connector> = {}): Connector => ({
  ...fake,
  id: 'inline',
  collect: async () => [job],
  ...changes,
});

describe('runCollection', () => {
  test('saves the jobs and records the run', async () => {
    const { id } = profile('fake');
    const { runId, summary } = await run(fake);

    expect(summary.sources).toEqual([
      {
        profile_id: id,
        source_id: 'fake',
        status: 'ok',
        attempts: 1,
        found: 3,
        new: 2,
        duplicates: 1,
        discarded: 1,
        approved: 1,
      },
    ]);
    expect(rows('job')).toMatchObject([
      { source_id: 'fake', status: 'new', run_id: runId, lang: null },
      { source_id: 'fake', status: 'discarded' },
    ]);
    expect(rows('job')[1]?.discard_reason).toMatch(/^allowlist/);
    const [saved] = rows('run');
    expect(saved).toMatchObject({ trigger: 'test' });
    expect(saved?.started_at).toBeTruthy();
    expect(saved?.finished_at).toBeTruthy();
    expect(JSON.parse(String(saved?.summary_json))).toEqual(summary);
  });

  test('records a failing source and keeps the others running', async () => {
    profile('inline', 'fake');
    const collect = vi.fn(async (): Promise<JobCandidate[]> => {
      throw new Error('boom');
    });
    const { summary } = await run(inline({ collect }), fake);

    expect(collect).toHaveBeenCalledTimes(3);
    expect(summary.sources).toMatchObject([
      { source_id: 'inline', status: 'failed', attempts: 3, error: 'boom' },
      { source_id: 'fake', status: 'ok', new: 2 },
    ]);
  });

  test('describes a new approved job once across profiles and runs', async () => {
    profile('inline');
    profile('inline');
    const describeJob = vi.fn(
      async () => 'Você vai trabalhar com uma equipe para você. Não é remoto.',
    );
    const connector = inline({ describe: describeJob });
    await run(connector);
    const [first] = rows('job');
    await run(connector);

    expect(describeJob).toHaveBeenCalledTimes(1);
    expect(rows('job')).toHaveLength(1);
    expect(rows('job')[0]).toMatchObject({ lang: 'pt', status: 'new' });
    expect(String(rows('job')[0]?.last_seen) > String(first?.last_seen)).toBe(
      true,
    );
    expect(rows('run')).toHaveLength(2);
  });

  test('does not describe a discarded job', async () => {
    profile('inline');
    const describeJob = vi.fn(async () => 'text');
    await run(
      inline({
        collect: async () => [{ ...job, title: 'Intern Developer' }],
        describe: describeJob,
      }),
    );

    expect(describeJob).not.toHaveBeenCalled();
    expect(rows('job')).toMatchObject([
      { status: 'discarded', discard_reason: 'blocklist: intern' },
    ]);
  });

  test('keeps the job when describe fails', async () => {
    profile('inline');
    const { summary } = await run(
      inline({
        describe: async () => {
          throw new Error('timeout');
        },
      }),
    );

    expect(rows('job')).toMatchObject([{ status: 'new', description: null }]);
    expect(summary.sources[0]).toMatchObject({ status: 'ok', approved: 1 });
    expect(summary.sources[0]?.error).toContain('timeout');
  });

  test('writes a run with no sources without active profiles', async () => {
    const { summary } = await run(fake);

    expect(summary).toEqual({ sources: [] });
    expect(rows('run')).toHaveLength(1);
  });

  test('writes the persona error to the run', async () => {
    profile('fake');
    rmSync(join(dataDir, 'persona'), { recursive: true });
    const { summary } = await run(fake);

    expect(summary.sources).toEqual([]);
    expect(summary.error).toBeTruthy();
    expect(rows('run')[0]?.finished_at).toBeTruthy();
  });
});

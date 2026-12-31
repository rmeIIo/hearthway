import { cpSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import {
  RateLimitError,
  type Connector,
  type JobCandidate,
} from '../connectors/types.js';
import { runMigrations } from '../db/migrate.js';
import type { LlmClient } from '../llm/client.js';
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
let listing: string;

beforeEach(() => {
  dataDir = mkdtempSync(join(tmpdir(), 'hw-pipeline-'));
  cpSync(fixture('persona/valid'), join(dataDir, 'persona'), {
    recursive: true,
  });
  db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  runMigrations(db, dataDir, undefined, () => {});
  clock = Date.UTC(2026, 0, 1);
  listing = response;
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
    sleep: async (ms) => {
      clock += ms;
    },
    fetchText: async (url) => {
      if (url !== FAKE_URL) throw new Error(`unexpected ${url}`);
      return listing;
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
    clock += 60_000;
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

  test('skips a source called within its minimum interval', async () => {
    profile('inline');
    const collect = vi.fn(async () => [job]);
    await run(inline({ collect }));
    const { summary } = await run(inline({ collect }));

    expect(collect).toHaveBeenCalledTimes(1);
    expect(summary.sources[0]).toMatchObject({
      status: 'ok',
      attempts: 0,
      skipped: 'min-interval',
    });
  });

  test('a queued source waits out the interval instead of skipping', async () => {
    profile('inline');
    profile('inline');
    profile('inline');
    const collect = vi.fn(async () => [job]);
    const sleep = vi.fn(async (ms: number) => {
      clock += ms;
    });
    const { summary } = await runCollection(db, {
      trigger: 'test',
      dataDir,
      connectors: [
        inline({
          collect,
          queue: true,
          policy: {
            minIntervalSeconds: 20,
            dailyLimit: 10,
            attribution: null,
          },
        }),
      ],
      now: () => new Date((clock += 1000)),
      sleep,
    });

    expect(collect).toHaveBeenCalledTimes(3);
    expect(summary.sources.some((s) => s.skipped)).toBe(false);
    expect(sleep).toHaveBeenCalledTimes(2);
    for (const [ms] of sleep.mock.calls) {
      expect(ms).toBeGreaterThan(15_000);
      expect(ms).toBeLessThanOrEqual(20_100);
    }
  });

  test('a queued source starts with the profiles collected longest ago', async () => {
    const ids = [1, 2, 3].map(() => profile('inline').id);
    const called: number[] = [];
    let blockAt: number | undefined = ids[1];
    const connector = inline({
      queue: true,
      collect: async (search) => {
        called.push(search.id);
        if (search.id === blockAt) {
          throw new RateLimitError('inline', 429, 120);
        }
        return [];
      },
    });
    await run(connector);
    expect(called).toEqual([ids[0], ids[1]]);

    called.length = 0;
    blockAt = undefined;
    clock += 120_000;
    await run(connector);
    expect(called).toEqual([ids[1], ids[2], ids[0]]);
  });

  test('a run stops at the source run limit and the next one goes on', async () => {
    const ids = Array.from({ length: 27 }, () => profile('inline').id);
    const called: number[] = [];
    const connector = inline({
      queue: true,
      runLimit: 5,
      collect: async (search) => {
        called.push(search.id);
        return [];
      },
    });
    const { summary } = await run(connector);

    expect(called).toEqual(ids.slice(0, 5));
    expect(summary.sources).toHaveLength(6);
    expect(summary.sources[5]).toMatchObject({
      status: 'ok',
      attempts: 0,
      skipped: 'run-limit',
      skippedProfiles: 22,
    });

    called.length = 0;
    clock += 60_000;
    await run(connector);
    expect(called).toEqual(ids.slice(5, 10));
  });

  test('retries count towards the run limit', async () => {
    profile('inline');
    profile('inline');
    const collect = vi.fn(async (): Promise<JobCandidate[]> => {
      throw new Error('boom');
    });
    const { summary } = await run(
      inline({ queue: true, runLimit: 2, collect }),
    );

    expect(collect).toHaveBeenCalledTimes(2);
    expect(summary.sources).toMatchObject([
      { status: 'failed', error: 'boom', skipped: 'run-limit' },
      { status: 'ok', skipped: 'run-limit', skippedProfiles: 1 },
    ]);
  });

  test('skips a source over its daily limit until the next day', async () => {
    profile('inline');
    const collect = vi.fn(async () => [job]);
    const connector = inline({
      collect,
      policy: { minIntervalSeconds: 0, dailyLimit: 1, attribution: null },
    });
    await run(connector);
    const { summary } = await run(connector);

    expect(collect).toHaveBeenCalledTimes(1);
    expect(summary.sources[0]).toMatchObject({
      status: 'ok',
      skipped: 'daily-limit',
    });

    clock += 24 * 60 * 60 * 1000;
    await run(connector);
    expect(collect).toHaveBeenCalledTimes(2);
  });

  test('stops a blocked source for the run and keeps the others', async () => {
    profile('inline', 'fake');
    profile('inline');
    profile('inline');
    const fetch = vi.fn(async (url: string) =>
      url === FAKE_URL
        ? new Response(response)
        : new Response(null, {
            status: 429,
            headers: { 'retry-after': '120' },
          }),
    );
    vi.stubGlobal('fetch', fetch);
    // No injected fetchText: the default one must raise RateLimitError.
    const blocked = inline({
      policy: { minIntervalSeconds: 0, dailyLimit: 10, attribution: null },
      collect: async (_search, ctx) => {
        await ctx.fetchText('https://jobs.example.com/search');
        return [];
      },
    });
    const { summary } = await runCollection(db, {
      trigger: 'test',
      dataDir,
      connectors: [blocked, fake],
      sleep: async () => {},
    }).finally(() => vi.unstubAllGlobals());

    // One for the blocked source, one for the fake connector.
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(summary.sources).toMatchObject([
      { source_id: 'inline', status: 'failed', attempts: 1 },
      {
        source_id: 'inline',
        status: 'ok',
        attempts: 0,
        skipped: 'blocked',
        skippedProfiles: 2,
      },
      { source_id: 'fake', status: 'ok', new: 2 },
    ]);
    expect(summary.sources[0]?.error).toContain('HTTP 429');
    expect(summary.sources[1]?.error).toBeUndefined();
    expect(blockedUntil()).toBeTruthy();
  });

  const blockedUntil = () =>
    db.prepare("SELECT blocked_until FROM source WHERE id = 'inline'").get()
      ?.blocked_until;
  const unlimited = {
    minIntervalSeconds: 0,
    dailyLimit: 10,
    attribution: null,
  };
  const throttled = (retryAfter?: number) =>
    vi.fn(async (): Promise<JobCandidate[]> => {
      throw new RateLimitError('inline', 429, retryAfter);
    });

  test('does not call a blocked source again until the cooldown ends', async () => {
    profile('inline');
    profile('inline');
    await run(inline({ policy: unlimited, collect: throttled(120) }));
    const collect = vi.fn(async () => [job]);
    const connector = inline({ policy: unlimited, collect });

    clock += 60_000;
    const { summary } = await run(connector);
    expect(collect).not.toHaveBeenCalled();
    expect(summary.sources).toMatchObject([
      { status: 'ok', attempts: 0, skipped: 'blocked', skippedProfiles: 2 },
    ]);
    expect(summary.sources.some((s) => s.error)).toBe(false);

    clock += 60_000;
    await run(connector);
    expect(collect).toHaveBeenCalledTimes(2);
  });

  test.each([
    [120, 120],
    [undefined, 3600],
  ])('blocks for Retry-After %s: %i seconds', async (retryAfter, seconds) => {
    profile('inline');
    await run(inline({ collect: throttled(retryAfter) }));

    // The fake clock moves a second on each read.
    const ahead = (Date.parse(String(blockedUntil())) - clock) / 1000;
    expect(ahead).toBeGreaterThan(seconds - 5);
    expect(ahead).toBeLessThanOrEqual(seconds);
  });

  test('grows the cooldown of repeated blocks until a search works', async () => {
    profile('inline');
    const block = async () => {
      // Past the previous cooldown.
      clock += 25 * 3600_000;
      await run(inline({ policy: unlimited, collect: throttled() }));
      const ahead = Date.parse(String(blockedUntil())) - clock;
      return Math.round(ahead / 3600_000);
    };

    const hours = [];
    for (let i = 0; i < 5; i++) hours.push(await block());
    expect(hours).toEqual([1, 4, 12, 24, 24]);

    clock += 25 * 3600_000;
    await run(inline({ policy: unlimited }));
    expect(await block()).toBe(1);
  });

  test('keeps the block of a 429 on describe', async () => {
    profile('inline');
    await run(
      inline({
        describe: async () => {
          throw new RateLimitError('inline', 429);
        },
      }),
    );

    expect(blockedUntil()).toBeTruthy();
  });

  const settings = (complete: LlmClient['complete']) => ({
    llm: { complete },
    model: 'm1',
    gapCeiling: 70,
  });
  const matchRun = (connector: Connector, complete: LlmClient['complete']) =>
    runCollection(db, {
      trigger: 'test',
      dataDir,
      connectors: [connector],
      match: settings(complete),
    });

  test('scores the approved jobs and triages them', async () => {
    profile('inline');
    const complete: LlmClient['complete'] = async ({ schema }) =>
      schema.parse({
        criteria: {
          required_skills: 80,
          desired_skills: 80,
          seniority: 80,
          domain: 80,
          location: 80,
        },
        gaps: [],
      });
    const { summary } = await matchRun(
      inline({ describe: async () => 'We need TypeScript.' }),
      complete,
    );

    expect(summary.sources[0]).toMatchObject({ approved: 1, matched: 1 });
    expect(rows('job')).toMatchObject([{ status: 'triaged' }]);
  });

  test('records an LLM error without failing the source', async () => {
    profile('inline');
    const { summary } = await matchRun(
      inline({ describe: async () => 'We need TypeScript.' }),
      async () => {
        throw new Error('LLM down');
      },
    );

    expect(summary.sources[0]).toMatchObject({ status: 'ok' });
    expect(summary.sources[0]?.error).toContain('LLM down');
    expect(rows('job')).toMatchObject([{ status: 'new' }]);
  });

  test('does not call the LLM without a description', async () => {
    profile('inline');
    const complete = vi.fn();
    await matchRun(inline({ describe: async () => null }), complete);

    expect(complete).not.toHaveBeenCalled();
    expect(rows('job')).toMatchObject([{ status: 'new' }]);
  });

  // One run a minute apart, past the fake connector's minimum interval.
  const later = (connector: Connector = fake) => {
    clock += 60_000;
    return run(connector);
  };
  const listed = JSON.stringify([
    {
      position: job.title,
      employer: job.company,
      city: null,
      link: job.apply_url,
      body: null,
    },
  ]);
  const status = () => rows('job')[0]?.status;

  test('closes a job gone for three runs and reopens it', async () => {
    profile('fake');
    listing = listed;
    await later();
    listing = '[]';
    await later();
    await later();
    expect(status()).toBe('new');
    await later();
    expect(status()).toBe('possibly_closed');
    listing = listed;
    await later();

    expect(rows('job')).toMatchObject([{ status: 'new', missed_runs: 0 }]);
  });

  test('does not count a failed or rate limited run', async () => {
    profile('fake');
    listing = listed;
    await later();
    listing = '[]';
    await later();
    listing = 'not json';
    const failed = await later();
    expect(failed.summary.sources[0]).toMatchObject({ status: 'failed' });
    listing = '[]';
    await later();
    // No clock advance: still inside the minimum interval.
    const limited = await run(fake);
    expect(limited.summary.sources[0]?.skipped).toBe('min-interval');

    expect(rows('job')).toMatchObject([{ status: 'new', missed_runs: 2 }]);
    await later();
    expect(status()).toBe('possibly_closed');
  });

  test('counts misses once per rotation of a run-limited source', async () => {
    const first = profile('inline').id;
    profile('inline');
    let listedNow = true;
    const connector = inline({
      policy: { minIntervalSeconds: 0, dailyLimit: 100, attribution: null },
      queue: true,
      runLimit: 1,
      // Only the first profile finds the job.
      collect: async (search) =>
        listedNow && search.id === first ? [job] : [],
    });
    const rotation = async () => {
      await run(connector);
      await run(connector);
    };

    await rotation();
    await rotation();
    expect(rows('job')).toMatchObject([{ status: 'new', missed_runs: 0 }]);

    listedNow = false;
    await rotation();
    await rotation();
    await rotation();
    // The rotation that began before the job left the listing does not count.
    await rotation();
    expect(status()).toBe('possibly_closed');

    // Seen again in a partial run: reopened right away.
    listedNow = true;
    await run(connector);
    expect(rows('job')).toMatchObject([{ status: 'new', missed_runs: 0 }]);
  });

  test('counts a job seen by any profile of the source', async () => {
    profile('inline');
    profile('inline');
    let calls = 0;
    const connector = inline({
      policy: { minIntervalSeconds: 0, dailyLimit: 100, attribution: null },
      // Only the first profile of each run gets the job back.
      collect: async () => (calls++ % 2 === 0 ? [job] : []),
    });
    for (let i = 0; i < 4; i++) await run(connector);

    expect(rows('job')).toMatchObject([{ status: 'new', missed_runs: 0 }]);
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

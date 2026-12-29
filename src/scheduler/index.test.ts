import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Connector, JobCandidate } from '../connectors/types.js';
import { runMigrations } from '../db/migrate.js';
import { createSearchProfile } from '../search-profiles/store.js';
import { DEFAULT_SCHEDULE, parseSchedule } from './cron.js';
import { startScheduler } from './index.js';

const fixture = (path: string) =>
  fileURLToPath(new URL(`../../test/fixtures/${path}`, import.meta.url));

// A computed path keeps the fixture outside tsc's rootDir (`src`).
const { connector: fake } = (await import(
  fixture('connectors/fake/connector.ts')
)) as { connector: Connector };

const TICK = 30_000;
// Local time, like the matcher. January 2026: the 5th is a Monday.
const at = (day: number, hour: number, minute = 0) =>
  new Date(2026, 0, day, hour, minute);

let dataDir: string;
let db: DatabaseSync;
let clock: Date;
let stop: () => void;
let runNow: () => boolean;
const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  dataDir = mkdtempSync(join(tmpdir(), 'hw-scheduler-'));
  cpSync(fixture('persona/valid'), join(dataDir, 'persona'), {
    recursive: true,
  });
  db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  runMigrations(db, dataDir, undefined, () => {});
  createSearchProfile(db, { keyword: 'developer', source_ids: ['fake'] });
});

afterEach(() => {
  stop();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  db.close();
  rmSync(dataDir, { recursive: true, force: true });
});

const start = (
  collect: Connector['collect'],
  {
    enabled = true,
    schedule = '* * * * *',
    ...options
  }: {
    enabled?: boolean;
    schedule?: string;
  } & Partial<
    Pick<Parameters<typeof startScheduler>[0], 'match' | 'digest'>
  > = {},
) => {
  ({ stop, runNow } = startScheduler({
    db,
    dataDir,
    connectors: [{ ...fake, collect }],
    sources: { fake: enabled },
    schedules: parseSchedule(schedule),
    logger,
    now: () => clock,
    tickMs: TICK,
    ...options,
  }));
};

const tick = (date: Date) => {
  clock = date;
  vi.advanceTimersByTime(TICK);
};

const finished = (times: number) =>
  vi.waitFor(() => expect(logger.info).toHaveBeenCalledTimes(times));

const runs = () => db.prepare('SELECT "trigger" FROM run').all();

test('never calls a disabled source and stores it as disabled', async () => {
  const collect = vi.fn(async (): Promise<JobCandidate[]> => []);
  start(collect, { enabled: false });
  tick(at(5, 8));
  await finished(1);

  expect(collect).not.toHaveBeenCalled();
  expect(db.prepare('SELECT id, enabled FROM source').all()).toMatchObject([
    { id: 'fake', enabled: 0 },
  ]);
});

test('runs once per matching minute', async () => {
  const collect = vi.fn(async (): Promise<JobCandidate[]> => []);
  start(collect);
  tick(at(5, 8));
  await finished(1);
  tick(at(5, 8));

  expect(runs()).toMatchObject([{ trigger: 'cron' }]);
  expect(collect).toHaveBeenCalledTimes(1);
});

test('skips the ticks while a run is in progress', async () => {
  let release = () => {};
  start(
    () =>
      new Promise<JobCandidate[]>((resolve) => {
        release = () => resolve([]);
      }),
  );
  tick(at(5, 8));
  await vi.waitFor(() =>
    expect(db.prepare('SELECT * FROM source_call').all()).toHaveLength(1),
  );
  tick(at(5, 8, 1));

  expect(runs()).toHaveLength(1);
  release();
  await finished(1);
  tick(at(5, 8, 2));
  expect(runs()).toHaveLength(2);
  await vi.waitFor(() =>
    expect(db.prepare('SELECT * FROM source_call').all()).toHaveLength(2),
  );
  release();
  await finished(2);
});

test.each([
  ['Monday 08:00', at(5, 8), 1],
  ['Monday 09:00', at(5, 9), 0],
  ['Saturday 12:00', at(3, 12), 1],
])('by default, %s gives %i run(s)', async (_label, date, expected) => {
  start(async () => [], { schedule: DEFAULT_SCHEDULE });
  tick(date);

  expect(runs()).toHaveLength(expected);
  await finished(expected);
});

const match = {
  model: 'm1',
  gapCeiling: 70,
  llm: {
    complete: async ({ user, schema }) => {
      const score = user.includes('Zeta Developer') ? 100 : 0;
      return schema.parse({
        criteria: {
          required_skills: score,
          desired_skills: score,
          seniority: score,
          domain: score,
          location: score,
        },
        gaps: [],
      });
    },
  },
} satisfies Parameters<typeof startScheduler>[0]['match'];

const found = (title: string, n: number): JobCandidate => ({
  title,
  company: 'Initech',
  location: null,
  apply_url: `https://jobs.example.com/${n}`,
  description: 'We build APIs.',
});

test.each([
  ['sends one digest of the jobs above the threshold', 'https://h.test/x', 1],
  ['calls nothing without a notification URL', '', 0],
])('%s', async (_label, webhookUrl, calls) => {
  const fetch = vi.fn<typeof globalThis.fetch>(async () => new Response());
  vi.stubGlobal('fetch', fetch);
  start(async () => [found('Zeta Developer', 1), found('Data Developer', 2)], {
    match,
    digest: { threshold: 70, webhookUrl, ntfyUrl: '' },
  });
  tick(at(5, 8));
  await finished(1);
  await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(calls));

  expect(db.prepare('SELECT * FROM job_match').all()).toHaveLength(2);
  const sent = fetch.mock.calls.flatMap(
    ([, init]) =>
      (JSON.parse(String(init?.body)) as { jobs: { title: string }[] }).jobs,
  );
  expect(sent.map((job) => job.title)).toEqual(calls ? ['Zeta Developer'] : []);
});

test('logs a failed run without throwing', async () => {
  start(async () => []);
  db.exec('DROP TABLE run');
  tick(at(5, 8));

  await vi.waitFor(() =>
    expect(logger.error).toHaveBeenCalledWith(
      'collection.failed',
      expect.anything(),
    ),
  );
});

test('runNow records a manual run and refuses a second one', async () => {
  let release = () => {};
  start(
    () =>
      new Promise<JobCandidate[]>((resolve) => {
        release = () => resolve([]);
      }),
  );
  clock = at(5, 8);

  expect(runNow()).toBe(true);
  expect(runNow()).toBe(false);
  await vi.waitFor(() =>
    expect(db.prepare('SELECT * FROM source_call').all()).toHaveLength(1),
  );
  expect(runs()).toMatchObject([{ trigger: 'manual' }]);
  release();
  await finished(1);
});

test('a manual run does not use up the scheduled minute', async () => {
  start(async () => []);
  clock = at(5, 8);
  runNow();
  await finished(1);
  tick(at(5, 8));
  await finished(2);

  expect(runs()).toMatchObject([{ trigger: 'manual' }, { trigger: 'cron' }]);
});

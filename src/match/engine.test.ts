import {
  cpSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { runMigrations } from '../db/migrate.js';
import {
  createLlmClient,
  LlmHttpError,
  type LlmClient,
} from '../llm/client.js';
import { recordConsent } from '../llm/privacy.js';
import { createLogger } from '../server/logger.js';
import { markStale, matchJob, type MatchDeps } from './engine.js';
import { PROMPT_VERSION } from './prompt.js';
import type { MatchResult } from './schema.js';

const fixture = fileURLToPath(
  new URL('../../test/fixtures/persona/valid', import.meta.url),
);

const answer: MatchResult = {
  criteria: {
    required_skills: 100,
    desired_skills: 100,
    seniority: 100,
    domain: 100,
    location: 100,
  },
  gaps: [{ requirement: 'Kubernetes', kind: 'required', reason: 'none' }],
};

let dataDir: string;
let db: DatabaseSync;
let prompts: string[];
let llm: LlmClient;

beforeEach(() => {
  dataDir = mkdtempSync(join(tmpdir(), 'hw-match-'));
  cpSync(fixture, join(dataDir, 'persona'), { recursive: true });
  db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  runMigrations(db, dataDir, undefined, () => {});
  prompts = [];
  llm = {
    complete: async ({ system, user, schema }) => {
      prompts.push(system + user);
      return schema.parse(answer);
    },
  };
});

afterEach(() => {
  db.close();
  rmSync(dataDir, { recursive: true, force: true });
});

const insertJob = (description: string | null = 'We need Kubernetes.') =>
  Number(
    db
      .prepare(
        `INSERT INTO job (title, company, description, status)
          VALUES ('Developer', 'Initech', ?, 'new')`,
      )
      .run(description).lastInsertRowid,
  );
const match = (id: number, deps: Partial<MatchDeps> = {}) =>
  matchJob(db, id, {
    dataDir,
    llm,
    model: 'm1',
    gapCeiling: 70,
    ...deps,
  });
const job = (id: number) =>
  db.prepare('SELECT status, description FROM job WHERE id = ?').get(id);
const matches = () => db.prepare('SELECT * FROM job_match ORDER BY id').all();

const editPersona = () => {
  const file = join(dataDir, 'persona', 'persona.yaml');
  writeFileSync(
    file,
    readFileSync(file, 'utf8').replace('Backend developer', 'Platform dev'),
  );
};

describe('matchJob', () => {
  test('stores a versioned match and triages the job', async () => {
    const id = insertJob();

    expect(await match(id)).toEqual({ status: 'matched', score: 70 });
    const [row] = matches();
    expect(row).toMatchObject({
      job_id: id,
      score: 70,
      model: 'm1',
      prompt_version: PROMPT_VERSION,
      stale: 0,
    });
    expect(JSON.parse(String(row?.gaps_json))).toEqual(answer.gaps);
    expect(JSON.parse(String(row?.breakdown_json))).toMatchObject({
      criteria: answer.criteria,
      capped: true,
    });
    expect(db.prepare('SELECT hash FROM persona_version').get()?.hash).toBe(
      row?.persona_hash,
    );
    expect(job(id)?.status).toBe('triaged');
    expect(db.prepare('SELECT note FROM stage_event').get()?.note).toBe(
      'match 70',
    );
  });

  test('reuses the cached match without calling the LLM', async () => {
    const id = insertJob();
    await match(id);
    db.prepare("UPDATE job SET status = 'new' WHERE id = ?").run(id);

    expect(await match(id)).toEqual({ status: 'reused', score: 70 });
    expect(prompts).toHaveLength(1);
    expect(matches()).toHaveLength(1);
    expect(job(id)?.status).toBe('triaged');
  });

  test('marks the old match stale after a persona change', async () => {
    const id = insertJob();
    await match(id);
    db.prepare("UPDATE job SET status = 'new' WHERE id = ?").run(id);
    editPersona();

    expect((await match(id)).status).toBe('matched');
    expect(matches().map((m) => m.stale)).toEqual([1, 0]);
  });

  test('marks matches of triaged jobs stale when the persona changes', async () => {
    const id = insertJob();
    await match(id);
    const hash = String(matches()[0]?.persona_hash);

    expect(markStale(db, hash)).toBe(0);
    expect(matches().map((m) => m.stale)).toEqual([0]);
    expect(markStale(db, 'other')).toBe(1);
    expect(markStale(db, 'other')).toBe(0);
    expect(matches().map((m) => m.stale)).toEqual([1]);
    expect(job(id)?.status).toBe('triaged');
    expect(prompts).toHaveLength(1);
  });

  test('skips a job that is not new or was discarded', async () => {
    const id = insertJob();
    db.prepare("UPDATE job SET discard_reason = 'x' WHERE id = ?").run(id);

    expect(await match(id)).toEqual({ status: 'skipped', reason: 'not-new' });
    expect(prompts).toEqual([]);
  });

  test('never rescores a triaged job with a stale match', async () => {
    const id = insertJob();
    await match(id);
    markStale(db, 'other');

    expect(await match(id)).toEqual({ status: 'skipped', reason: 'not-new' });
    expect(prompts).toHaveLength(1);
  });

  test('skips without a provider', async () => {
    const id = insertJob();

    expect(await match(id, { llm: null })).toEqual({
      status: 'skipped',
      reason: 'no-provider',
    });
    expect(job(id)?.status).toBe('new');
  });

  const config = {
    baseUrl: 'http://localhost:11434/v1',
    apiKey: '',
    model: 'm1',
    dailyCallLimit: 10,
  };
  const realClient = (fetchImpl: typeof fetch) =>
    createLlmClient({
      config,
      secrets: [],
      db,
      logger: createLogger({ secrets: [], sink: () => {} }),
      fetchImpl,
    });

  test('skips without consent, sending nothing', async () => {
    const id = insertJob();
    const fetchImpl = vi.fn<typeof fetch>();

    expect(await match(id, { llm: realClient(fetchImpl) })).toEqual({
      status: 'skipped',
      reason: 'no-consent',
    });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(matches()).toEqual([]);
    expect(job(id)?.status).toBe('new');
  });

  test('calls only the LLM URL', async () => {
    recordConsent(db, config);
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      Response.json({
        choices: [{ message: { content: JSON.stringify(answer) } }],
      }),
    );
    const global = vi.fn<typeof fetch>();
    vi.stubGlobal('fetch', global);

    await match(insertJob(), { llm: realClient(fetchImpl) }).finally(() =>
      vi.unstubAllGlobals(),
    );

    expect(fetchImpl.mock.calls.map(([url]) => url)).toEqual([
      'http://localhost:11434/v1/chat/completions',
    ]);
    expect(global).not.toHaveBeenCalled();
    expect(matches()).toHaveLength(1);
  });

  test('describes the job first and saves the text', async () => {
    const id = insertJob(null);

    await match(id, { describe: async () => 'Described text' });

    expect(job(id)?.description).toBe('Described text');
    expect(prompts[0]).toContain('Described text');
  });

  test('keeps the job new when there is no description', async () => {
    const id = insertJob(null);

    expect(await match(id, { describe: async () => null })).toEqual({
      status: 'skipped',
      reason: 'no-description',
    });
    await expect(
      match(id, {
        describe: async () => {
          throw new Error('timeout');
        },
      }),
    ).rejects.toThrow('timeout');
    expect(prompts).toEqual([]);
    expect(job(id)?.status).toBe('new');
  });

  test('rethrows LLM errors and stores nothing', async () => {
    const id = insertJob();
    const failing: LlmClient = {
      complete: async () => {
        throw new LlmHttpError(500);
      },
    };

    await expect(match(id, { llm: failing })).rejects.toThrow(LlmHttpError);
    expect(matches()).toEqual([]);
    expect(job(id)?.status).toBe('new');
  });

  test('never puts a sensitive value in the prompt', async () => {
    await match(insertJob());

    expect(prompts[0]).toContain('Ada Example');
    for (const value of ['ada@example.com', '555 0100', '1 Sample Street']) {
      expect(prompts[0]).not.toContain(value);
    }
  });
});

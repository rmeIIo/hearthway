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
import { afterEach, beforeEach, expect, test } from 'vitest';
import { RULES, RULES_VERSION } from '../../rules/index.js';
import { runMigrations } from '../db/migrate.js';
import {
  LlmConsentError,
  LlmOutputError,
  type LlmClient,
} from '../llm/client.js';
import { runResumeCycle } from './cycle.js';

const fixture = fileURLToPath(
  new URL('../../test/fixtures/persona/valid', import.meta.url),
);

// acme-api passes every rule; globex-reports invents a number, so facts fails.
const GOOD = 'acme-api';
const BAD = 'globex-reports';

let dataDir: string;
let db: DatabaseSync;
let jobId: number;
let prompts: string[];
/** One entry per LLM call: the bullet to select, or the error to throw. */
let script: (string | Error)[];
let duringCall: () => void;

const llm: LlmClient = {
  complete: async ({ system, user, schema }) => {
    prompts.push(system + user);
    duringCall();
    const next = script.shift();
    if (next === undefined) throw new Error('unexpected LLM call');
    if (next instanceof Error) throw next;
    return schema.parse({ bulletIds: [next] });
  },
};

beforeEach(() => {
  dataDir = mkdtempSync(join(tmpdir(), 'hw-cycle-'));
  cpSync(fixture, join(dataDir, 'persona'), { recursive: true });
  const file = join(dataDir, 'persona', 'experiences', 'globex.md');
  writeFileSync(
    file,
    readFileSync(file, 'utf8').replace(
      'com PostgreSQL.',
      'com PostgreSQL.\n      en: Automated 99 monthly reports.',
    ),
  );
  db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  runMigrations(db, dataDir, undefined, () => {});
  jobId = Number(
    db
      .prepare(
        `INSERT INTO job (title, company, description, lang, status)
          VALUES ('Developer', 'Initech', 'We need TypeScript.', 'en', 'triaged')`,
      )
      .run().lastInsertRowid,
  );
  prompts = [];
  script = [];
  duringCall = () => {};
});

afterEach(() => {
  db.close();
  rmSync(dataDir, { recursive: true, force: true });
});

const run = () => runResumeCycle(db, jobId, { dataDir, llm, model: 'm1' });
const status = () =>
  db.prepare('SELECT status FROM job WHERE id = ?').get(jobId)?.status;
const events = () => db.prepare('SELECT to_stage, note FROM stage_event').all();
const resumes = () =>
  db
    .prepare(
      'SELECT id, state, pdf_path, rules_version FROM resume ORDER BY id',
    )
    .all();
const states = () => resumes().map((row) => row.state);
const results = (resumeId: unknown) =>
  db
    .prepare(
      'SELECT rule_id, passed, detail FROM validation_result WHERE resume_id = ?',
    )
    .all(Number(resumeId));

const expectFullRecord = () => {
  for (const row of resumes()) {
    expect(row.rules_version).toBe(RULES_VERSION);
    expect(row.pdf_path).toBeNull();
    expect(
      results(row.id)
        .map((r) => r.rule_id)
        .sort(),
    ).toEqual(RULES.map((rule) => rule.id).sort());
  }
};

test('approves on the first try with one LLM call', async () => {
  script = [GOOD];

  expect(await run()).toMatchObject({ status: 'ready', moved: true });
  expect(prompts).toHaveLength(1);
  expect(states()).toEqual(['ready for review']);
  expect(status()).toBe('resume_ready');
  expect(events()).toEqual([
    { to_stage: 'resume_ready', note: 'resume validated' },
  ]);
  expectFullRecord();
});

test('retries with the stored messages, then approves', async () => {
  script = [BAD, GOOD];

  expect(await run()).toMatchObject({ status: 'ready', moved: true });
  expect(states()).toEqual(['rejected', 'ready for review']);
  expect(prompts).toHaveLength(2);
  const failed = results(resumes()[0]!.id).filter((r) => !r.passed);
  expect(failed.length).toBeGreaterThan(0);
  for (const { rule_id, detail } of failed) {
    for (const message of JSON.parse(String(detail)) as string[]) {
      expect(prompts[0]).not.toContain(message);
      expect(prompts[1]).toContain(`rejected for: ${rule_id}: ${message}`);
    }
  }
  expect(status()).toBe('resume_ready');
  expectFullRecord();
});

test('blocks after a second rejection and keeps the job triaged', async () => {
  script = [BAD, BAD];

  const outcome = await run();

  expect(outcome).toMatchObject({ status: 'blocked' });
  if (outcome.status !== 'blocked') return;
  expect(outcome.resumeId).toBe(resumes()[1]!.id);
  expect(states()).toEqual(['rejected', 'blocked']);
  expect(outcome.reasons.map((r) => r.message)).toContain(
    'bullets.0.text has a number that is not the bullet metric',
  );
  for (const { message } of outcome.reasons) {
    expect(message).not.toMatch(/99|Automated|Globex/);
  }
  expect(results(outcome.resumeId).some((r) => !r.passed)).toBe(true);
  expect(status()).toBe('triaged');
  expect(events()).toEqual([]);
  expectFullRecord();
});

test('returns the skip when the retry has no consent', async () => {
  const details = { provider: 'p', model: 'm1', purpose: 'resume' };
  script = [BAD, new LlmConsentError({ ...details, system: '', user: '' })];

  expect(await run()).toMatchObject({
    status: 'skipped',
    reason: 'no-consent',
  });
  expect(states()).toEqual(['rejected']);
  expect(status()).toBe('triaged');
});

test('propagates an LLM error on the retry', async () => {
  script = [BAD, new LlmOutputError('nope')];

  await expect(run()).rejects.toThrow(LlmOutputError);
  expect(states()).toEqual(['rejected']);
  expect(status()).toBe('triaged');
});

test('saves the state but not the stage if the job left triaged', async () => {
  script = [GOOD];
  duringCall = () => {
    db.prepare("UPDATE job SET status = 'discarded' WHERE id = ?").run(jobId);
  };

  expect(await run()).toMatchObject({ status: 'ready', moved: false });
  expect(states()).toEqual(['ready for review']);
  expect(status()).toBe('discarded');
  expect(events()).toEqual([]);
});

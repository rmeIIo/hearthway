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
import { LlmConsentError, type LlmClient } from '../llm/client.js';
import { generateResume, type ResumeDeps } from './generate.js';
import { RESUME_PROMPT_VERSION } from './prompt.js';

const fixture = fileURLToPath(
  new URL('../../test/fixtures/persona/valid', import.meta.url),
);

let dataDir: string;
let db: DatabaseSync;
let prompts: string[];
let bulletIds: string[];
let llm: LlmClient;

beforeEach(() => {
  dataDir = mkdtempSync(join(tmpdir(), 'hw-resume-'));
  cpSync(fixture, join(dataDir, 'persona'), { recursive: true });
  db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  runMigrations(db, dataDir, undefined, () => {});
  prompts = [];
  bulletIds = ['acme-api'];
  llm = {
    complete: async ({ user, schema }) => {
      prompts.push(user);
      return schema.parse({ bulletIds });
    },
  };
});

afterEach(() => {
  db.close();
  rmSync(dataDir, { recursive: true, force: true });
});

const insertJob = (lang: string | null = 'en') =>
  Number(
    db
      .prepare(
        `INSERT INTO job (title, company, description, lang, status)
          VALUES ('Developer', 'Initech', 'We use TypeScript.', ?, 'new')`,
      )
      .run(lang).lastInsertRowid,
  );
const generate = (id: number, deps: Partial<ResumeDeps> = {}) =>
  generateResume(db, id, { dataDir, llm, model: 'm1', ...deps });
const resumes = () => db.prepare('SELECT * FROM resume').all();

test('stores the draft, its versions and one result per rule', async () => {
  const id = insertJob();

  const outcome = await generate(id);

  expect(outcome).toMatchObject({ status: 'generated', warnings: [] });
  expect(outcome.excluded).toContainEqual({
    bulletId: 'acme-queue',
    reason: 'metric PENDING',
  });
  const [row] = resumes();
  expect(row).toMatchObject({
    job_id: id,
    lang: 'en',
    state: 'draft',
    model: 'm1',
    prompt_version: RESUME_PROMPT_VERSION,
    rules_version: RULES_VERSION,
  });
  expect(row?.persona_hash).toBeTruthy();
  expect(row?.created_at).toBeTruthy();
  expect(JSON.parse(String(row?.content_json))).toMatchObject({
    language: 'en',
    links: [{ label: 'Portfolio', url: 'https://example.com/ada' }],
    bullets: [
      {
        bulletId: 'acme-api',
        text: 'Cut order API response time by 40% with TypeScript.',
        claims: [{ kind: 'role', value: 'Backend developer' }],
      },
    ],
  });
  expect(
    db.prepare('SELECT rule_id FROM validation_result').all(),
  ).toHaveLength(RULES.length);
  expect(prompts[0]).not.toContain('ada@example.com');
  expect(prompts[0]).not.toContain('acme-queue');
});

test('keeps the order and drops unknown and duplicate ids', async () => {
  bulletIds = ['globex-reports', 'nope', 'acme-api', 'globex-reports'];

  const outcome = await generate(insertJob('pt'));

  // The fixture has no PT role for Globex, so give it one.
  expect(outcome).toMatchObject({ reason: 'no-language' });
  const file = join(dataDir, 'persona', 'experiences', 'globex.md');
  writeFileSync(
    file,
    readFileSync(file, 'utf8').replace('role:\n', 'role:\n  pt: Dev\n'),
  );
  expect(await generate(insertJob('pt'))).toMatchObject({
    status: 'generated',
    warnings: ['Unknown or duplicate ids dropped: 2'],
  });
  const content = JSON.parse(String(resumes()[0]?.content_json));
  expect(content.bullets.map((b: { bulletId: string }) => b.bulletId)).toEqual([
    'globex-reports',
    'acme-api',
  ]);
});

test('skips an unknown language without calling the LLM', async () => {
  expect(await generate(insertJob(null))).toMatchObject({
    status: 'skipped',
    reason: 'no-language',
    warnings: ['The job language is unknown'],
  });
  expect(prompts).toEqual([]);
  expect(resumes()).toEqual([]);
});

test('writes nothing without consent or a provider', async () => {
  const id = insertJob();
  const refusing: LlmClient = {
    complete: async () => {
      throw new LlmConsentError({
        provider: 'p',
        model: 'm1',
        purpose: 'resume',
        system: '',
        user: '',
      });
    },
  };

  expect(await generate(id, { llm: refusing })).toMatchObject({
    reason: 'no-consent',
  });
  expect(await generate(id, { llm: null })).toMatchObject({
    reason: 'no-provider',
  });
  expect(resumes()).toEqual([]);
});

test('stores only the first 8 ids and names the ones cut', async () => {
  const ids = Array.from({ length: 10 }, (_, i) => `extra-${i}`);
  const file = join(dataDir, 'persona', 'experiences', 'acme.md');
  const extra = ids
    .map(
      (id) => `  - id: ${id}
    tags: []
    text:
      en: Shipped 1 release.
    metric: 1
    origin: user
    confirmed: true
`,
    )
    .join('');
  writeFileSync(
    file,
    readFileSync(file, 'utf8').replace('bullets:\n', `bullets:\n${extra}`),
  );
  // Reversed, so the stored order can only come from the LLM.
  bulletIds = [...ids].reverse();

  expect(await generate(insertJob())).toMatchObject({
    status: 'generated',
    warnings: ['Selected bullets left out by the limit of 8: extra-1, extra-0'],
  });
  const content = JSON.parse(String(resumes()[0]?.content_json));
  expect(content.bullets.map((b: { bulletId: string }) => b.bulletId)).toEqual(
    bulletIds.slice(0, 8),
  );
});

test('writes nothing when no id is usable', async () => {
  bulletIds = ['nope'];

  expect(await generate(insertJob())).toMatchObject({ reason: 'no-selection' });
  expect(resumes()).toEqual([]);
});

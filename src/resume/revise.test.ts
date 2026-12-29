import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { runMigrations } from '../db/migrate.js';
import { pdfPath } from './assemble.js';
import { generateResume } from './generate.js';
import { reviseResume } from './revise.js';

const fixture = fileURLToPath(
  new URL('../../test/fixtures/persona/valid', import.meta.url),
);
const GOOD = 'Cut order API response time by 40% with TypeScript.';
// Passes the facts rules, but does not start in the past tense.
const STYLE = 'Cutting order API response time by 40% with TypeScript.';
const FACT = 'Cut order API response time by 90% with TypeScript.';

let dataDir: string;
let db: DatabaseSync;
let jobId: number;
let resumeId: number;

beforeEach(async () => {
  dataDir = mkdtempSync(join(tmpdir(), 'hw-revise-'));
  cpSync(fixture, join(dataDir, 'persona'), { recursive: true });
  db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  runMigrations(db, dataDir, undefined, () => {});
  jobId = Number(
    db
      .prepare(
        `INSERT INTO job (title, description, lang, status)
          VALUES ('Developer', 'We need TypeScript.', 'en', 'triaged')`,
      )
      .run().lastInsertRowid,
  );
  const generated = await generateResume(db, jobId, {
    dataDir,
    model: 'm1',
    llm: {
      complete: async ({ schema }) => schema.parse({ bulletIds: ['acme-api'] }),
    },
  });
  if (generated.status !== 'generated') throw new Error('not generated');
  resumeId = generated.resumeId;
});

afterEach(() => {
  db.close();
  rmSync(dataDir, { recursive: true, force: true });
});

const revise = (text: string, acceptStyleWarnings?: boolean) =>
  reviseResume(
    db,
    resumeId,
    { texts: { 'acme-api': text }, acceptStyleWarnings },
    { dataDir },
  );
const resume = () =>
  db
    .prepare(
      `SELECT state, style_accepted, pdf_path, content_json FROM resume
        WHERE id = ?`,
    )
    .get(resumeId)!;
const stage = () =>
  db.prepare('SELECT status FROM job WHERE id = ?').get(jobId)?.status;
const failed = () =>
  db
    .prepare(
      `SELECT rule_id FROM validation_result
        WHERE resume_id = ? AND passed = 0`,
    )
    .all(resumeId)
    .map((row) => row.rule_id);

test('a wrong number blocks, even with accepted warnings', async () => {
  const outcome = await revise(FACT, true);

  expect(outcome.status).toBe('blocked');
  expect(resume()).toMatchObject({ state: 'blocked', style_accepted: 0 });
  expect(failed()).toEqual(['facts']);
  expect(stage()).toBe('triaged');
});

test('style issues block until accepted', async () => {
  expect((await revise(STYLE)).status).toBe('blocked');
  expect(failed()).toEqual(['bullet']);
  expect(stage()).toBe('triaged');

  expect(await revise(STYLE, true)).toMatchObject({
    status: 'ready',
    moved: true,
  });
  expect(resume()).toMatchObject({
    state: 'ready for review',
    style_accepted: 1,
  });
  expect(String(resume().content_json)).toContain(STYLE);
  expect(stage()).toBe('resume_ready');
});

test('a clean edit replaces the results and removes the old PDF', async () => {
  await revise(FACT);
  const path = pdfPath(dataDir, resumeId);
  mkdirSync(join(dataDir, 'resumes'));
  writeFileSync(path, '%PDF-old');
  db.prepare('UPDATE resume SET pdf_path = ?').run(path);

  expect((await revise(GOOD)).status).toBe('ready');
  expect(failed()).toEqual([]);
  expect(resume().pdf_path).toBeNull();
  expect(existsSync(path)).toBe(false);
});

test('refuses an unknown resume, unknown bullet or empty text', async () => {
  const before = resume();
  const save = (id: number, texts: Record<string, string>) =>
    reviseResume(db, id, { texts }, { dataDir });

  expect(await save(99, {})).toEqual({ status: 'not-found' });
  expect(await save(resumeId, { nope: GOOD })).toEqual({ status: 'invalid' });
  expect(await revise('  ')).toEqual({ status: 'invalid' });
  expect(resume()).toEqual(before);
});

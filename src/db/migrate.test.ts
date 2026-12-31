import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { runMigrations } from './migrate.js';
import { migrations } from './migrations.js';
import { openDatabase } from './open.js';

const latest = migrations[migrations.length - 1].version;
let root: string;
let dataDir: string;
let db: DatabaseSync;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'hearthway-'));
  dataDir = join(root, 'data');
  db = openDatabase(dataDir);
});

afterEach(() => {
  db.close();
  rmSync(root, { recursive: true, force: true });
});

const pragma = (name: string) => db.prepare(`PRAGMA ${name}`).get()?.[name];

const tables = () =>
  db
    .prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name",
    )
    .all()
    .map((row) => row.name);

test('a fresh directory reaches the latest version with all tables', () => {
  runMigrations(db, dataDir);

  expect(existsSync(join(dataDir, 'hearthway.db'))).toBe(true);
  expect(pragma('foreign_keys')).toBe(1);
  expect(pragma('journal_mode')).toBe('wal');
  expect(pragma('user_version')).toBe(latest);
  expect(tables()).toEqual([
    'job',
    'job_match',
    'llm_call',
    'persona_version',
    'privacy_consent',
    'resume',
    'run',
    'search_profile',
    'source',
    'source_call',
    'stage_event',
    'validation_result',
  ]);
});

test('a new source starts with no blocks counted', () => {
  runMigrations(db, dataDir);
  db.exec("INSERT INTO source (id, enabled) VALUES ('new', 1)");

  expect(db.prepare('SELECT block_count FROM source').get()?.block_count).toBe(
    0,
  );
});

test('a second run changes nothing and creates no backup', () => {
  runMigrations(db, dataDir);
  const before = pragma('schema_version');

  runMigrations(db, dataDir);

  expect(pragma('schema_version')).toBe(before);
  expect(pragma('user_version')).toBe(latest);
  expect(existsSync(join(dataDir, 'backups'))).toBe(false);
});

test('foreign keys are enforced', () => {
  runMigrations(db, dataDir);

  expect(() =>
    db.exec('INSERT INTO job_match (job_id, stale) VALUES (999, 0)'),
  ).toThrow(/FOREIGN KEY/);
});

test('job.canonical_url is unique', () => {
  runMigrations(db, dataDir);
  const insert = "INSERT INTO job (canonical_url) VALUES ('https://x.test/1')";
  db.exec(insert);

  expect(() => db.exec(insert)).toThrow(/UNIQUE/);
});

test('a failing migration is rolled back', () => {
  runMigrations(db, dataDir);
  const broken = {
    version: latest + 1,
    name: 'broken',
    sql: 'CREATE TABLE half (id INTEGER); NOT SQL;',
  };

  expect(() => runMigrations(db, dataDir, [...migrations, broken])).toThrow();
  expect(pragma('user_version')).toBe(latest);
  expect(tables()).not.toContain('half');
});

test('a newer database is refused and left alone', () => {
  db.exec(`PRAGMA user_version = ${latest + 1}`);

  expect(() => runMigrations(db, dataDir)).toThrow(/newer/);
  expect(pragma('user_version')).toBe(latest + 1);
  expect(tables()).toEqual([]);
});

test('a pending migration on an existing database copies data/ first', () => {
  runMigrations(db, dataDir);
  db.exec("INSERT INTO source (id, enabled) VALUES ('kept', 1)");
  const backups = join(dataDir, 'backups');
  mkdirSync(join(backups, 'older'), { recursive: true });
  const next = {
    version: latest + 1,
    name: 'next',
    sql: 'DELETE FROM source;',
  };

  runMigrations(db, dataDir, [...migrations, next]);

  const [name] = readdirSync(backups).filter((n) => n !== 'older');
  expect(name).toMatch(new RegExp(`^pre-v${latest}-to-v${latest + 1}-`));
  expect(existsSync(join(backups, name, 'backups'))).toBe(false);
  const copy = new DatabaseSync(join(backups, name, 'hearthway.db'));
  expect(copy.prepare('SELECT id FROM source').get()?.id).toBe('kept');
  expect(copy.prepare('PRAGMA user_version').get()?.user_version).toBe(latest);
  copy.close();
});

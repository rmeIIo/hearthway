import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { runMigrations } from '../db/migrate.js';
import { openDatabase } from '../db/open.js';
import {
  createSearchProfile,
  listActiveSearchProfiles,
  listSearchProfiles,
  updateSearchProfile,
  validateSearchProfile,
} from './store.js';

let root: string;
let db: DatabaseSync;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'hw-profiles-'));
  db = openDatabase(root);
  runMigrations(db, root, undefined, () => {});
});

afterEach(() => {
  db.close();
  rmSync(root, { recursive: true, force: true });
});

const badFields = (input: unknown, partial = false) => {
  const result = partial
    ? validateSearchProfile(input, { partial: true })
    : validateSearchProfile(input, { partial: false });
  return result.ok ? [] : result.fields.map((f) => f.field);
};

test.each([
  [{}, 'keyword'],
  [{ keyword: '' }, 'keyword'],
  [{ keyword: '   ' }, 'keyword'],
  [{ keyword: 'a'.repeat(201) }, 'keyword'],
  [{ keyword: 'a', location: 'a'.repeat(201) }, 'location'],
  [{ keyword: 'a', experience_levels: 'mid' }, 'experience_levels'],
  [{ keyword: 'a', experience_levels: ['mid', ''] }, 'experience_levels'],
  [
    { keyword: 'a', experience_levels: ['principal-engineer'] },
    'experience_levels',
  ],
  [{ keyword: 'a', remote: 'any' }, 'remote'],
  [{ keyword: 'a', source_ids: [''] }, 'source_ids'],
  [{ keyword: 'a', enabled: 1 }, 'enabled'],
  [{ keyword: 'a', nope: 1 }, 'nope'],
  [[], 'body'],
])('rejects %j naming %s', (input, field) => {
  expect(badFields(input)).toEqual([field]);
});

test('accepts a 200 char keyword and rejects an empty patch', () => {
  expect(badFields({ keyword: 'a'.repeat(200) })).toEqual([]);
  expect(badFields({}, true)).toEqual(['body']);
});

test('creates with defaults and updates only the patched fields', () => {
  const input = validateSearchProfile(
    { keyword: ' backend ', experience_levels: ['Mid'] },
    { partial: false },
  );
  if (!input.ok) throw new Error('invalid input');
  const created = createSearchProfile(db, input.value);
  expect(created).toEqual({
    id: 1,
    keyword: 'backend',
    location: null,
    experience_levels: ['mid'],
    remote: false,
    source_ids: [],
    enabled: true,
  });

  const updated = updateSearchProfile(db, created.id, {
    location: 'Remote',
    remote: true,
  });
  expect(updated).toEqual({ ...created, location: 'Remote', remote: true });
  expect(listSearchProfiles(db)).toEqual([updated]);
  expect(updateSearchProfile(db, 99, { enabled: false })).toBeUndefined();
});

test('lists only enabled profiles as active, ordered by id', () => {
  createSearchProfile(db, { keyword: 'a' });
  createSearchProfile(db, { keyword: 'b', enabled: false });
  createSearchProfile(db, { keyword: 'c' });
  createSearchProfile(db, { keyword: 'd' });
  updateSearchProfile(db, 4, { enabled: false });

  expect(listActiveSearchProfiles(db).map((p) => p.keyword)).toEqual([
    'a',
    'c',
  ]);
  expect(listSearchProfiles(db)).toHaveLength(4);
});

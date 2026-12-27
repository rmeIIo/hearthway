import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { runMigrations } from '../db/migrate.js';
import { openDatabase } from '../db/open.js';
import {
  canonicalUrl,
  dedupHash,
  findJobId,
  upsertJob,
  type JobCandidate,
} from './dedup.js';

const base = 'https://x.test/jobs/1';

describe('canonicalUrl', () => {
  test.each([
    [`${base}?utm_source=x&fbclid=y`, base],
    [`${base}?UTM_SOURCE=x&utm_medium=y`, base],
    [`${base}?trackingId=a&GCLID=b&gh_src=c`, base],
    [`${base}?id=7`, `${base}?id=7`],
    [`${base}?ref=12345&ref_src=a`, `${base}?ref=12345&ref_src=a`],
    [`${base}#apply`, base],
    [`${base}?b=2&a=1`, `${base}?a=1&b=2`],
    // Sorting is by key only, so repeated keys keep their order.
    [`${base}?b=0&a=2&a=1`, `${base}?a=2&a=1&b=0`],
    [`${base}//`, base],
    ['https://x.test/', 'https://x.test/'],
    ['HTTPS://Example.COM/Jobs/1', 'https://example.com/Jobs/1'],
    [`${base}?q=a%20b`, `${base}?q=a+b`],
  ])('%s', (raw, expected) => {
    expect(canonicalUrl(raw)).toBe(expected);
    expect(canonicalUrl(expected)).toBe(expected);
  });

  test.each(['mailto:a@x.test', 'javascript:alert(1)', 'not a url', ''])(
    'rejects %j',
    (raw) => {
      expect(canonicalUrl(raw)).toBeNull();
    },
  );
});

describe('dedupHash', () => {
  const hash = (title: string, location?: string | null) =>
    dedupHash('Acme', title, location);

  test.each([
    ['Café Ltda', 'cafe ltda'],
    ['Senior  Dev!', ' senior dev '],
    ['ISTANBUL', 'istanbul'],
    ['İstanbul', 'istanbul'],
  ])('%s equals %s', (a, b) => {
    expect(hash(a)).toBe(hash(b));
  });

  test('null, undefined and empty location are equal', () => {
    expect(hash('Dev', null)).toBe(hash('Dev', ''));
    expect(hash('Dev', undefined)).toBe(hash('Dev', null));
  });

  test('keeps different jobs apart', () => {
    expect(hash('C++ Engineer')).not.toBe(hash('C# Engineer'));
    expect(hash('Dev', 'Lisbon')).not.toBe(hash('Dev', 'Porto'));
    expect(dedupHash('a b', 'c', null)).not.toBe(dedupHash('a', 'b c', null));
  });

  test('is null without a company or a title', () => {
    expect(hash('')).toBeNull();
    expect(hash('!!!')).toBeNull();
    expect(dedupHash('', 'Dev', null)).toBeNull();
  });

  test.each(['Разработчик', '開発者'])('hashes %s', (title) => {
    expect(hash(title)).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('upsertJob', () => {
  let root: string;
  let db: DatabaseSync;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'hw-dedup-'));
    db = openDatabase(root);
    runMigrations(db, root, undefined, () => {});
    db.exec(
      "INSERT INTO source (id, enabled) VALUES ('linkedin', 1), ('remotive', 1)",
    );
  });

  afterEach(() => {
    db.close();
    rmSync(root, { recursive: true, force: true });
  });

  const job: JobCandidate = {
    url: base,
    title: 'Developer',
    company: 'Acme',
    location: 'Lisbon',
    sourceId: 'linkedin',
  };
  const early = '2026-01-01T00:00:00.000Z';
  const later = '2026-01-02T00:00:00.000Z';
  const rows = () =>
    db
      .prepare('SELECT * FROM job ORDER BY id')
      .all()
      .map((row) => ({ ...row }));

  test('inserts a new job with both keys', () => {
    const url = ` ${base}?utm_source=x `;
    const result = upsertJob(db, { ...job, url }, early);

    expect(result.created).toBe(true);
    expect(rows()).toMatchObject([
      {
        id: result.id,
        canonical_url: base,
        dedup_hash: dedupHash('Acme', 'Developer', 'Lisbon'),
        source_id: 'linkedin',
        title: 'Developer',
        company: 'Acme',
        location: 'Lisbon',
        apply_url: url.trim(),
        first_seen: early,
        last_seen: early,
      },
    ]);
  });

  test('inserts with status new by default', () => {
    upsertJob(db, job, early);

    expect(rows()).toMatchObject([{ status: 'new' }]);
  });

  test('stores the optional fields on insert only', () => {
    db.exec(
      `INSERT INTO run (id) VALUES (3);
      INSERT INTO search_profile (id, remote, enabled) VALUES (5, 1, 1)`,
    );
    const fields = {
      runId: 3,
      searchProfileId: 5,
      description: 'Build things',
      lang: 'en',
    };
    upsertJob(db, job, early, fields);
    upsertJob(db, job, later, { description: 'Other', lang: 'pt' });

    expect(rows()).toMatchObject([
      {
        run_id: 3,
        search_profile_id: 5,
        description: 'Build things',
        lang: 'en',
      },
    ]);
  });

  test('findJobId looks up by canonical URL, then by hash', () => {
    expect(findJobId(db, job)).toBeNull();
    const { id } = upsertJob(db, job, early);

    expect(findJobId(db, { ...job, title: 'Other' })).toBe(id);
    expect(findJobId(db, { ...job, url: `${base}0` })).toBe(id);
    expect(
      findJobId(db, { ...job, url: `${base}0`, title: 'Other' }),
    ).toBeNull();
  });

  test.each<[string, Partial<JobCandidate>]>([
    ['the same URL', {}],
    ['tracking noise', { url: `${base}?utm_source=x`, title: 'Other' }],
    [
      'another source and URL',
      { url: 'https://y.test/9', sourceId: 'remotive', company: 'ACME' },
    ],
    ['the same URL with another title', { title: 'Designer' }],
  ])('%s only moves last_seen', (_name, changes) => {
    const { id } = upsertJob(db, job, early);
    const [before] = rows();

    expect(upsertJob(db, { ...job, ...changes }, later)).toEqual({
      id,
      created: false,
    });
    expect(rows()).toEqual([{ ...before, last_seen: later }]);
  });

  test('keeps a different title and company apart', () => {
    upsertJob(db, job, early);
    const other = { url: `${base}0`, title: 'Designer', company: 'Globex' };

    expect(upsertJob(db, { ...job, ...other }, later).created).toBe(true);
    expect(rows()).toHaveLength(2);
  });

  test('skips the hash key when the title is empty', () => {
    upsertJob(db, { ...job, title: '' }, early);
    upsertJob(db, { ...job, title: '', url: `${base}0` }, early);

    expect(rows()).toHaveLength(2);
  });

  test('never moves last_seen back', () => {
    upsertJob(db, job, later);
    upsertJob(db, job, early);

    expect(rows()).toMatchObject([{ last_seen: later }]);
  });

  test('backfills a missing dedup_hash on a URL hit', () => {
    db.prepare(
      'INSERT INTO job (canonical_url, first_seen, last_seen) VALUES (?, ?, ?)',
    ).run(base, early, early);

    expect(upsertJob(db, job, later).created).toBe(false);
    expect(rows()).toMatchObject([
      { dedup_hash: dedupHash('Acme', 'Developer', 'Lisbon'), title: null },
    ]);
  });

  test('matches by hash when the URL is invalid', () => {
    upsertJob(db, { ...job, url: 'not a url' }, early);

    expect(upsertJob(db, { ...job, url: 'not a url' }, later).created).toBe(
      false,
    );
    expect(rows()).toMatchObject([{ canonical_url: null, last_seen: later }]);
  });

  test('rolls back a failed insert', () => {
    expect(() => upsertJob(db, { ...job, sourceId: 'nope' }, early)).toThrow(
      /FOREIGN KEY/,
    );
    expect(upsertJob(db, job, early).created).toBe(true);
  });
});

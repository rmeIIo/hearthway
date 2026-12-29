import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { runMigrations } from '../db/migrate.js';
import { openDatabase } from '../db/open.js';
import { selectDigest, sendDigest, type DigestJob } from './digest.js';

describe('selectDigest', () => {
  let root: string;
  let db: DatabaseSync;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'hw-digest-'));
    db = openDatabase(root);
    runMigrations(db, root, undefined, () => {});
    db.exec('INSERT INTO run (id) VALUES (1), (2)');
  });

  afterEach(() => {
    db.close();
    rmSync(root, { recursive: true, force: true });
  });

  const insertJob = (runId: number, title: string, reason?: string) =>
    Number(
      db
        .prepare(
          `INSERT INTO job (run_id, title, company, apply_url, discard_reason)
            VALUES (?, ?, 'Initech', 'https://x.test/1', ?)`,
        )
        .run(runId, title, reason ?? null).lastInsertRowid,
    );
  const insertMatch = (jobId: number, score: number, stale = 0) =>
    db
      .prepare('INSERT INTO job_match (job_id, score, stale) VALUES (?, ?, ?)')
      .run(jobId, score, stale);
  const scores = (threshold = 70) =>
    selectDigest(db, 2, threshold).map((job) => job.score);

  test('lists only this run at or above the threshold, best first', () => {
    for (const score of [71, 55, 82]) {
      insertMatch(insertJob(2, `job ${score}`), score);
    }
    insertMatch(insertJob(1, 'earlier run'), 90);
    insertMatch(insertJob(2, 'stale'), 88, 1);
    insertJob(2, 'discarded', 'level');

    expect(scores()).toEqual([82, 71]);
    expect(selectDigest(db, 2, 70)[0]).toEqual({
      id: expect.any(Number),
      title: 'job 82',
      company: 'Initech',
      location: null,
      score: 82,
      url: 'https://x.test/1',
    });
  });

  test('includes the threshold itself and uses the latest fresh match', () => {
    insertMatch(insertJob(2, 'at'), 70);
    insertMatch(insertJob(2, 'below'), 69);
    const rescored = insertJob(2, 'rescored');
    insertMatch(rescored, 95);
    insertMatch(rescored, 40);

    expect(scores()).toEqual([70]);
  });
});

describe('sendDigest', () => {
  const jobs: DigestJob[] = [
    {
      id: 1,
      title: 'Developer',
      company: 'Initech',
      location: 'Lisbon',
      score: 82,
      url: 'https://x.test/1',
    },
  ];
  const channels = {
    webhookUrl: 'https://hook.test/secret-hook',
    ntfyUrl: 'https://ntfy.test/secret-topic',
    threshold: 70,
  };
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const ok = () =>
    vi.fn<typeof fetch>(async () => new Response(null, { status: 200 }));

  beforeEach(() => vi.resetAllMocks());

  test('posts JSON to the webhook and text with a title to ntfy', async () => {
    const fetch = ok();
    await sendDigest(jobs, channels, { fetch, logger });

    const [webhook, ntfy] = fetch.mock.calls;
    expect(webhook?.[0]).toBe(channels.webhookUrl);
    expect(webhook?.[1]).toMatchObject({
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
    });
    expect(JSON.parse(String(webhook?.[1]?.body))).toEqual({
      threshold: 70,
      jobs,
    });
    expect(ntfy?.[0]).toBe(channels.ntfyUrl);
    expect(ntfy?.[1]).toMatchObject({
      method: 'POST',
      headers: { Title: 'Hearthway: 1 vagas acima de 70' },
      body: '82 - Developer, Initech (Lisbon)\nhttps://x.test/1',
    });
  });

  test.each([
    [
      'a network error',
      async (): Promise<Response> => {
        throw new TypeError(`cannot reach ${channels.webhookUrl}`);
      },
    ],
    ['an HTTP error', async () => new Response('no', { status: 500 })],
  ])('logs %s without the URL and still sends the other', async (_, fail) => {
    const fetch = ok().mockImplementationOnce(fail);
    await sendDigest(jobs, channels, { fetch, logger });

    expect(fetch).toHaveBeenCalledTimes(2);
    expect(logger.error).toHaveBeenCalledExactlyOnceWith(
      'digest.failed',
      expect.objectContaining({ channel: 'webhook' }),
    );
    expect(JSON.stringify(logger.error.mock.calls)).not.toContain('secret');
  });

  test('calls nothing without jobs or without URLs', async () => {
    const fetch = ok();
    await sendDigest([], channels, { fetch, logger });
    await sendDigest(
      jobs,
      { webhookUrl: '', ntfyUrl: '', threshold: 70 },
      { fetch, logger },
    );

    expect(fetch).not.toHaveBeenCalled();
  });
});

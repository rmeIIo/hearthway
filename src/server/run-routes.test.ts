import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { get, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { runMigrations } from '../db/migrate.js';
import { openDatabase } from '../db/open.js';
import { createServer } from './index.js';
import { handleRuns } from './run-routes.js';

let root: string;
let db: DatabaseSync;
let server: ReturnType<typeof createServer>;
let url: string;

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'hw-runs-'));
  db = openDatabase(root);
  runMigrations(db, root, undefined, () => {});
  server = createServer({ db });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  url = `http://127.0.0.1:${port}/api/runs`;
});

afterEach(async () => {
  server.close();
  await once(server, 'close');
  db.close();
  rmSync(root, { recursive: true, force: true });
});

const insertRun = (summary: object | null = { sources: [] }) =>
  Number(
    db
      .prepare(
        `INSERT INTO run ("trigger", started_at, finished_at, summary_json)
          VALUES ('cron', '2026-01-01T00:00:00.000Z', ?, ?)`,
      )
      .run(
        summary && '2026-01-01T00:01:00.000Z',
        summary && JSON.stringify(summary),
      ).lastInsertRowid,
  );

const entry = (source_id: string, extra: object = {}) => ({
  profile_id: 1,
  source_id,
  status: 'ok',
  attempts: 1,
  found: 2,
  new: 1,
  duplicates: 1,
  discarded: 0,
  approved: 1,
  ...extra,
});

const list = async (query = '') => {
  const res = await fetch(url + query);
  return { status: res.status, body: await res.json() };
};

test('returns empty lists when there are no runs', async () => {
  expect(await list()).toEqual({
    status: 200,
    body: { runs: [], by_source: [] },
  });
});

test('returns each run with its sources and totals per source', async () => {
  const failed = entry('b', { status: 'failed', error: 'boom; again' });
  const first = insertRun({ sources: [entry('a'), failed] });
  const second = insertRun({
    sources: [entry('b', { status: 'failed' }), entry('b', { profile_id: 2 })],
  });
  const { body } = await list();
  expect(body.runs.map((r: { id: number }) => r.id)).toEqual([second, first]);
  expect(body.runs[1]).toEqual({
    id: first,
    trigger: 'cron',
    started_at: '2026-01-01T00:00:00.000Z',
    finished_at: '2026-01-01T00:01:00.000Z',
    error: null,
    sources: [entry('a'), failed],
  });
  expect(body.by_source).toEqual([
    { source_id: 'a', runs: 1, failed: 0, skipped: 0 },
    { source_id: 'b', runs: 2, failed: 2, skipped: 0 },
  ]);
});

test('does not count a skipped source as failed', async () => {
  insertRun({ sources: [entry('a', { skipped: 'daily-limit' })] });
  insertRun({
    sources: [entry('a', { status: 'failed', skipped: 'min-interval' })],
  });
  expect((await list()).body.by_source).toEqual([
    { source_id: 'a', runs: 2, failed: 1, skipped: 1 },
  ]);
});

test('passes the run error through and tolerates an unfinished run', async () => {
  insertRun({ sources: [], error: 'persona: invalid' });
  insertRun(null);
  const { runs } = (await list()).body;
  expect(runs[0]).toMatchObject({
    finished_at: null,
    error: null,
    sources: [],
  });
  expect(runs[1]).toMatchObject({ error: 'persona: invalid' });
});

test('tells an interrupted run from a running one', async () => {
  insertRun(null);
  db.prepare(`INSERT INTO run ("trigger", started_at) VALUES ('cron', ?)`).run(
    new Date().toISOString(),
  );
  const { runs } = (await list()).body;
  expect(runs[0]).not.toHaveProperty('interrupted');
  expect(runs[1]).toMatchObject({ interrupted: true });
});

test('returns the 50 newest runs by default, up to the limit asked', async () => {
  const ids = Array.from({ length: 51 }, () => insertRun()).reverse();
  const listed = async (query = '') =>
    (await list(query)).body.runs.map((r: { id: number }) => r.id);
  expect(await listed()).toEqual(ids.slice(0, 50));
  expect(await listed('?limit=1')).toEqual(ids.slice(0, 1));
  expect(await listed('?limit=200')).toEqual(ids);
});

test.each(['0', 'abc', '201', '1.5', ''])('refuses limit=%s', async (limit) => {
  const { status, body } = await list(`?limit=${limit}`);
  expect(status).toBe(400);
  expect(body).toMatchObject({
    error: 'validation',
    fields: [{ field: 'limit' }],
  });
});

const post = async (runNow?: () => boolean, type = 'application/json') => {
  const other = createServer({ db, runNow });
  other.listen(0, '127.0.0.1');
  await once(other, 'listening');
  const { port } = other.address() as AddressInfo;
  const res = await fetch(`http://127.0.0.1:${port}/api/runs`, {
    method: 'POST',
    headers: { 'content-type': type },
    body: '{}',
  });
  const result = { status: res.status, body: await res.json() };
  other.close();
  return result;
};

test.each([
  [true, 202, { started: true }],
  [false, 409, { error: 'already_running' }],
])('POST with runNow() %s answers %i', async (started, status, body) => {
  expect(await post(() => started)).toEqual({ status, body });
});

test('POST without JSON answers 415 and starts nothing', async () => {
  const runNow = vi.fn(() => true);
  expect((await post(runNow, 'text/plain')).status).toBe(415);
  expect(runNow).not.toHaveBeenCalled();
});

test('POST without a scheduler answers 503', async () => {
  expect((await post()).status).toBe(503);
});

test('leaves other methods alone', () => {
  const req = { url: '/api/runs', method: 'DELETE' } as IncomingMessage;
  expect(handleRuns(db, req, {} as ServerResponse)).toBe(false);
});

test('refuses a foreign Host', async () => {
  // fetch() does not let a test override Host.
  const status = await new Promise((done) => {
    get(url, { headers: { host: 'evil.test' } }, (res) => {
      res.resume();
      done(res.statusCode);
    });
  });
  expect(status).toBe(403);
});

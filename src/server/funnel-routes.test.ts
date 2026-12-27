import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { runMigrations } from '../db/migrate.js';
import { openDatabase } from '../db/open.js';
import { createServer } from './index.js';

let root: string;
let db: DatabaseSync;
let server: ReturnType<typeof createServer>;
let url: string;

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'hw-funnel-'));
  db = openDatabase(root);
  runMigrations(db, root, undefined, () => {});
  server = createServer({ db });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  url = `http://127.0.0.1:${port}/api/funnel`;
});

afterEach(async () => {
  server.close();
  await once(server, 'close');
  db.close();
  rmSync(root, { recursive: true, force: true });
});

const insertJob = (status: string) =>
  Number(
    db
      .prepare('INSERT INTO job (title, company, status) VALUES (?, ?, ?)')
      .run('Dev', 'Acme', status).lastInsertRowid,
  );

const move = async (id: number, body: unknown, type = 'application/json') => {
  const res = await fetch(`${url}/jobs/${id}/stage`, {
    method: 'POST',
    headers: { 'content-type': type },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
};

const board = async () => (await fetch(url)).json();

const written = () => ({
  jobs: db.prepare('SELECT id, status FROM job ORDER BY id').all(),
  events: db.prepare('SELECT * FROM stage_event ORDER BY id').all(),
});

test('returns the board with ordered history, without possibly_closed', async () => {
  const id = insertJob('applied');
  insertJob('possibly_closed');
  const insert = db.prepare(
    `INSERT INTO stage_event (job_id, from_stage, to_stage, note, at)
      VALUES (?, ?, ?, ?, ?)`,
  );
  insert.run(id, 'resume_ready', 'applied', 'b', '2026-02-01T00:00:00.000Z');
  insert.run(id, 'triaged', 'resume_ready', null, '2026-01-01T00:00:00.000Z');

  expect(await board()).toEqual({
    stages: [
      'new',
      'triaged',
      'resume_ready',
      'applied',
      'interview',
      'offer',
      'discarded',
      'rejected',
    ],
    jobs: [
      {
        id,
        title: 'Dev',
        company: 'Acme',
        stage: 'applied',
        history: [
          {
            from: 'triaged',
            to: 'resume_ready',
            note: null,
            at: '2026-01-01T00:00:00.000Z',
          },
          {
            from: 'resume_ready',
            to: 'applied',
            note: 'b',
            at: '2026-02-01T00:00:00.000Z',
          },
        ],
      },
    ],
  });
});

test('a dated move stores the date and returns the card', async () => {
  const id = insertJob('resume_ready');
  const result = await move(id, {
    to: 'applied',
    date: '2026-01-02',
    note: ' via site ',
  });

  expect(result.status).toBe(200);
  expect(result.body).toMatchObject({
    id,
    stage: 'applied',
    history: [{ note: 'via site', at: '2026-01-02T00:00:00.000Z' }],
  });
  expect((await board()).jobs).toEqual([result.body]);
});

test('an undated move needs no note or date', async () => {
  const id = insertJob('new');
  expect(await move(id, { to: 'discarded' })).toMatchObject({
    status: 200,
    body: { stage: 'discarded', history: [{ note: null }] },
  });
});

test('a system-only move returns 409 and writes nothing', async () => {
  const id = insertJob('new');
  const before = written();

  expect(await move(id, { to: 'triaged' })).toEqual({
    status: 409,
    body: { error: 'invalid_transition', from: 'new', to: 'triaged' },
  });
  expect(written()).toEqual(before);
});

test.each([
  [{ to: 'applied', note: 'n' }, ['date']],
  [{ to: 'applied', date: '2026-01-02' }, ['note']],
  [{ to: 'applied', date: '2026-01-02', note: ' ' }, ['note']],
  [{ to: 'applied', date: '2026-02-30', note: 'n' }, ['date']],
  [{ to: 'applied', date: '2999-01-01', note: 'n' }, ['date']],
  [{ to: 'discarded', note: 1 }, ['note']],
  [{ to: 'possibly_closed' }, ['to']],
  [null, ['to']],
  ['{nope', ['body']],
])('rejects %j without writing', async (body, fields) => {
  const id = insertJob('resume_ready');
  const before = written();

  const result = await move(id, body);

  expect(result.status).toBe(400);
  expect(result.body.error).toBe('validation');
  expect(result.body.fields.map((f: { field: string }) => f.field)).toEqual(
    fields,
  );
  expect(written()).toEqual(before);
});

test('returns 404 for an unknown job', async () => {
  expect(await move(99, { to: 'discarded' })).toEqual({
    status: 404,
    body: { error: 'not_found' },
  });
});

test('refuses text/plain without writing', async () => {
  const id = insertJob('new');
  const before = written();

  expect((await move(id, { to: 'discarded' }, 'text/plain')).status).toBe(415);
  expect(written()).toEqual(before);
});

test('a foreign Host is refused (DNS rebinding)', async () => {
  // fetch does not let the Host header be set.
  const req = request(url, { headers: { host: 'attacker.example' } }).end();
  const [res] = await once(req, 'response');
  res.resume();

  expect(res.statusCode).toBe(403);
});

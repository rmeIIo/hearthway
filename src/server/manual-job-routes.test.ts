import { once } from 'node:events';
import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import {
  createServer as createHttpServer,
  request,
  type Server,
} from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { RateLimitError } from '../connectors/types.js';
import { runMigrations } from '../db/migrate.js';
import { openDatabase } from '../db/open.js';
import type { MatchSettings } from '../match/engine.js';
import { createServer } from './index.js';
import { handleManualJobs } from './manual-job-routes.js';

let root: string;
let db: DatabaseSync;
let servers: Server[];
let page: () => Promise<string>;
let match: MatchSettings | undefined;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'hw-manual-routes-'));
  cpSync(
    fileURLToPath(
      new URL('../../test/fixtures/persona/valid', import.meta.url),
    ),
    join(root, 'persona'),
    { recursive: true },
  );
  db = openDatabase(root);
  runMigrations(db, root, undefined, () => {});
  servers = [];
  match = undefined;
});

afterEach(async () => {
  for (const server of servers) {
    server.close();
    await once(server, 'close');
  }
  db.close();
  rmSync(root, { recursive: true, force: true });
});

async function listen(server: Server): Promise<number> {
  servers.push(server);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return (server.address() as AddressInfo).port;
}

async function post(path: string, body: unknown) {
  const port = await listen(
    createHttpServer((req, res) => {
      void handleManualJobs(db, root, req, res, () => page(), match);
    }),
  );
  const res = await fetch(`http://127.0.0.1:${port}/api/jobs/manual${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json()) as unknown };
}

const url = 'https://jobs.example.com/1';
const jobs = () => db.prepare('SELECT COUNT(*) AS n FROM job').get()!.n;

test('extracts the text without saving anything', async () => {
  page = async () =>
    '<title>Developer</title><script>x()</script><p>Build things</p>';

  expect(await post('/extract', { url })).toEqual({
    status: 200,
    body: {
      apply_url: url,
      text: 'Developer Build things',
      title_guess: 'Developer',
    },
  });
  expect(jobs()).toBe(0);
});

test('refuses a non-http URL', async () => {
  for (const bad of ['file:///etc/passwd', 'javascript:alert(1)']) {
    expect((await post('/extract', { url: bad })).status).toBe(400);
    const job = { apply_url: bad, title: 'Dev', company: 'Acme' };
    expect((await post('', job)).status).toBe(400);
  }
});

test('asks for the text when the page cannot be read', async () => {
  page = () => Promise.reject(new RateLimitError('manual', 403));

  expect(await post('/extract', { url })).toMatchObject({
    status: 422,
    body: { message: expect.stringContaining('Paste the job text') },
  });
});

test('asks for the text of a script-only page', async () => {
  page = async () =>
    `<html><head><title>Careers</title></head><body>
      <noscript>Enable JavaScript to run this app.</noscript>
      <div id="root"></div><script src="/app.js"></script></body></html>`;

  expect((await post('/extract', { url })).status).toBe(422);
});

test('requires a title, and a URL or a text', async () => {
  expect((await post('', { apply_url: url, company: 'Acme' })).status).toBe(
    400,
  );
  expect((await post('', { title: 'Dev', company: 'Acme' })).status).toBe(400);
});

test('creates a job from a long text', async () => {
  const job = {
    title: 'Developer',
    company: 'Acme',
    description: 'é'.repeat(20_000),
  };

  expect(await post('', job)).toMatchObject({
    status: 201,
    body: { created: true },
  });
  expect(await post('', job)).toMatchObject({
    status: 200,
    body: { created: false },
  });
});

test('saves the job and reports a match error', async () => {
  match = {
    llm: {
      complete: async () => {
        throw new Error('LLM down');
      },
    },
    model: 'm1',
    gapCeiling: 70,
  };
  const job = { title: 'Developer', company: 'Acme', description: 'Build.' };

  expect(await post('', job)).toMatchObject({
    status: 201,
    body: { created: true, match_error: 'LLM down' },
  });
  expect(jobs()).toBe(1);
});

test('refuses a foreign Host', async () => {
  const port = await listen(createServer({ db, dataDir: root }));
  const req = request({
    port,
    host: '127.0.0.1',
    method: 'POST',
    path: '/api/jobs/manual',
    headers: { host: 'evil.example' },
  });
  req.end();
  const [res] = await once(req, 'response');
  res.resume();

  expect(res.statusCode).toBe(403);
});

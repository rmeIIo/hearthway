import { once } from 'node:events';
import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { request, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { runMigrations } from '../db/migrate.js';
import type { LlmClient } from '../llm/client.js';
import { createServer } from './index.js';

const fixture = fileURLToPath(
  new URL('../../test/fixtures/persona/valid', import.meta.url),
);
// Passes the facts rules, but does not start in the past tense.
const STYLE = 'Cutting order API response time by 40% with TypeScript.';
const FACT = 'Cut order API response time by 90% with TypeScript.';

const llm: LlmClient = {
  complete: async ({ schema }) => schema.parse({ bulletIds: ['acme-api'] }),
};

let dataDir: string;
let db: DatabaseSync;
let server: Server;

async function start(client: LlmClient | null = llm) {
  server = createServer({
    db,
    dataDir,
    renderer: null,
    match: { llm: client, model: 'm1', gapCeiling: 70 },
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
}

const port = () => (server.address() as AddressInfo).port;
const call = (path: string, init?: RequestInit) =>
  fetch(`http://127.0.0.1:${port()}/api/${path}`, init);
const generate = () => call('jobs/1/resume', { method: 'POST' });
const put = (id: number, body: unknown) =>
  call(`resumes/${id}`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
const edit = (text: string, acceptStyleWarnings?: boolean) =>
  put(1, { texts: { 'acme-api': text }, acceptStyleWarnings });

beforeEach(() => {
  dataDir = mkdtempSync(join(tmpdir(), 'hw-resume-routes-'));
  cpSync(fixture, join(dataDir, 'persona'), { recursive: true });
  db = new DatabaseSync(':memory:');
  runMigrations(db, dataDir, undefined, () => {});
  db.prepare(
    `INSERT INTO job (id, title, description, lang, status)
      VALUES (1, 'Developer', 'We need TypeScript.', 'en', 'triaged')`,
  ).run();
});

afterEach(() => {
  server.close();
  db.close();
  rmSync(dataDir, { recursive: true, force: true });
});

test('generates a resume and returns it with its issues', async () => {
  await start();
  expect((await call('jobs/1/resume')).status).toBe(404);

  expect(await (await generate()).json()).toMatchObject({ status: 'ready' });
  const res = await call('jobs/1/resume');
  expect(res.status).toBe(200);
  expect(await res.json()).toMatchObject({
    id: 1,
    state: 'ready for review',
    style_accepted: false,
    content: { bullets: [{ bulletId: 'acme-api' }] },
    issues: [],
  });
});

test('blocks a fact and accepts a style warning', async () => {
  await start();
  await generate();

  expect(await (await edit(FACT, true)).json()).toMatchObject({
    state: 'blocked',
    issues: [{ rule: 'facts' }],
  });
  expect(await (await call('jobs/1/resume')).json()).toMatchObject({
    state: 'blocked',
    issues: [{ rule: 'facts' }],
  });
  expect(await (await edit(STYLE, true)).json()).toMatchObject({
    state: 'ready for review',
    issues: [{ rule: 'bullet', kind: 'style' }],
  });
});

test('refuses bad edits and unknown ids', async () => {
  await start();
  await generate();

  expect((await put(1, { texts: { nope: STYLE } })).status).toBe(400);
  expect((await put(1, {})).status).toBe(400);
  expect((await put(99, { texts: {} })).status).toBe(404);
  const form = await call('resumes/1', { method: 'PUT', body: '{}' });
  expect(form.status).toBe(415);
  const crossSite = await call('jobs/1/resume', {
    method: 'POST',
    headers: { origin: 'https://evil.example', 'content-type': 'text/plain' },
  });
  expect(crossSite.status).toBe(415);
});

test('reports why nothing was generated', async () => {
  await start();
  const res = await call('jobs/99/resume', { method: 'POST' });
  expect(res.status).toBe(409);
  expect(await res.json()).toEqual({ error: 'skipped', reason: 'not-found' });
});

test('answers 503 without a provider', async () => {
  await start(null);
  const res = await generate();
  expect(res.status).toBe(503);
  expect(await res.json()).toEqual({ error: 'no_provider' });
});

// fetch does not let a test set Host.
test('refuses a foreign Host', async () => {
  await start();
  for (const [method, path] of [
    ['GET', '/api/jobs/1/resume'],
    ['POST', '/api/jobs/1/resume'],
    ['PUT', '/api/resumes/1'],
  ]) {
    const req = request({
      host: '127.0.0.1',
      port: port(),
      method,
      path,
      headers: { host: 'evil.example' },
    });
    req.end();
    const [res] = await once(req, 'response');
    res.resume();
    expect(res.statusCode).toBe(403);
  }
});

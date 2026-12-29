import { once } from 'node:events';
import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { runMigrations } from '../db/migrate.js';
import { openDatabase } from '../db/open.js';
import { createLlmClient } from '../llm/client.js';
import { recordConsent } from '../llm/privacy.js';
import { createServer } from './index.js';
import { createLogger } from './logger.js';

const llmConfig = {
  baseUrl: 'http://localhost:11434/v1',
  apiKey: '',
  model: 'm1',
  dailyCallLimit: 1,
};
const criteria = {
  required_skills: 100,
  desired_skills: 100,
  seniority: 100,
  domain: 100,
  location: 100,
};

let root: string;
let db: DatabaseSync;
let servers: ReturnType<typeof createServer>[];

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'hw-reprocess-routes-'));
  cpSync(
    fileURLToPath(
      new URL('../../test/fixtures/persona/valid', import.meta.url),
    ),
    join(root, 'persona'),
    { recursive: true },
  );
  db = openDatabase(root);
  runMigrations(db, root, undefined, () => {});
  db.prepare(
    "INSERT INTO persona_version (hash, loaded_at) VALUES ('old', 'x')",
  ).run();
  servers = [];
});

afterEach(async () => {
  for (const server of servers) {
    server.close();
    await once(server, 'close');
  }
  db.close();
  rmSync(root, { recursive: true, force: true });
});

function insertStaleJob() {
  const id = db
    .prepare(
      `INSERT INTO job (title, company, description, status)
        VALUES ('Developer', 'Initech', 'Build.', 'triaged')`,
    )
    .run().lastInsertRowid;
  db.prepare(
    `INSERT INTO job_match (job_id, persona_hash, score, breakdown_json,
      gaps_json, model, prompt_version, created_at, stale)
      VALUES (?, 'old', 1, '{}', '[]', 'm1', 'v', 'x', 1)`,
  ).run(id);
}

async function start({ provider = true } = {}) {
  const llm = createLlmClient({
    config: llmConfig,
    secrets: [],
    db,
    logger: createLogger({ secrets: [], sink: () => {} }),
    fetchImpl: async () =>
      Response.json({
        choices: [
          { message: { content: JSON.stringify({ criteria, gaps: [] }) } },
        ],
      }),
  });
  const server = createServer({
    db,
    dataDir: root,
    llmConfig,
    match: { llm: provider ? llm : null, model: 'm1', gapCeiling: 70 },
  });
  servers.push(server);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  return { port, url: `http://127.0.0.1:${port}/api/matches/reprocess` };
}

async function post(url: string, calls: unknown, headers = {}) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify({ calls }),
  });
  return { status: res.status, body: (await res.json()) as unknown };
}

const llmCalls = () =>
  db.prepare('SELECT COUNT(*) AS n FROM llm_call').get()!.n;

test('estimates and then reprocesses', async () => {
  recordConsent(db, llmConfig);
  insertStaleJob();
  const { url } = await start();

  expect(await (await fetch(url)).json()).toEqual({
    calls: 1,
    remaining: 1,
    consent: true,
    configured: true,
  });
  expect(llmCalls()).toBe(0);
  expect(await post(url, 2)).toEqual({
    status: 409,
    body: { error: 'estimate_changed' },
  });
  expect(await post(url, 1)).toEqual({
    status: 200,
    body: { matched: 1, skipped: 0, failed: 0 },
  });
  expect(llmCalls()).toBe(1);
});

test('refuses without consent, sending nothing', async () => {
  insertStaleJob();
  const { url } = await start();

  expect(await (await fetch(url)).json()).toMatchObject({
    consent: false,
    notice: { model: 'm1', user: expect.stringContaining('Initech') },
  });

  expect(await post(url, 1)).toEqual({
    status: 409,
    body: { error: 'consent_required' },
  });
  expect(llmCalls()).toBe(0);
});

test('refuses more calls than the daily limit has left', async () => {
  recordConsent(db, llmConfig);
  insertStaleJob();
  insertStaleJob();
  const { url } = await start();

  expect(await post(url, 2)).toMatchObject({
    status: 422,
    body: { remaining: 1 },
  });
  expect(llmCalls()).toBe(0);
});

test('answers 503 without a provider', async () => {
  const { url } = await start({ provider: false });

  expect((await post(url, 0)).status).toBe(503);
});

test('refuses a bad body and a non-JSON cross-origin POST', async () => {
  const { url } = await start();

  expect((await post(url, 'many')).status).toBe(400);
  expect(
    (
      await post(url, 0, {
        'content-type': 'text/plain',
        origin: 'http://evil.example',
      })
    ).status,
  ).toBe(415);
});

test('refuses a foreign Host', async () => {
  const { port } = await start();
  const req = request({
    port,
    host: '127.0.0.1',
    path: '/api/matches/reprocess',
    headers: { host: 'evil.example' },
  });
  req.end();
  const [res] = await once(req, 'response');
  res.resume();

  expect(res.statusCode).toBe(403);
});

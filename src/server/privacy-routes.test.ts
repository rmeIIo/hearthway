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

const llmConfig = {
  baseUrl: 'http://user:pass@localhost:11434/v1?key=abc',
  apiKey: 'sk-SECRET',
  model: 'm1',
  dailyCallLimit: 1,
};

let root: string;
let db: DatabaseSync;
let servers: ReturnType<typeof createServer>[];

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'hw-privacy-'));
  db = openDatabase(root);
  runMigrations(db, root, undefined, () => {});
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

const listen = async (options: Parameters<typeof createServer>[0]) => {
  const server = createServer(options);
  servers.push(server);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  return `http://127.0.0.1:${port}/api/llm/privacy`;
};

// fetch does not let the caller override Host.
const statusFor = (url: string, method: string, host: string) =>
  new Promise<number | undefined>((resolve, reject) => {
    request(url, { method, headers: { host } }, (res) => {
      res.resume();
      resolve(res.statusCode);
    })
      .on('error', reject)
      .end();
  });

const rows = () =>
  db.prepare('SELECT COUNT(*) AS n FROM privacy_consent').get()?.n;

test('POST records consent once and GET reflects it', async () => {
  const url = await listen({ db, llmConfig });
  const expected = { provider: 'http://localhost:11434/v1', model: 'm1' };
  const get = async () => (await fetch(url)).json();

  expect(await get()).toEqual({ accepted: false, ...expected });
  for (let i = 0; i < 2; i++) {
    expect((await fetch(url, { method: 'POST' })).status).toBe(204);
  }
  expect(await get()).toEqual({ accepted: true, ...expected });
  expect(rows()).toBe(1);
});

test('a foreign Host gets 403 and records nothing', async () => {
  const url = await listen({ db, llmConfig });
  for (const method of ['GET', 'POST']) {
    expect(await statusFor(url, method, 'evil.example')).toBe(403);
  }
  expect(rows()).toBe(0);
});

test('a cross-site POST cannot accept the notice', async () => {
  const url = await listen({ db, llmConfig });
  const res = await fetch(url, {
    method: 'POST',
    headers: { origin: 'http://evil.example' },
  });
  expect(res.status).toBe(415);
  expect(rows()).toBe(0);
});

test('without a database both methods get 503', async () => {
  const url = await listen({ llmConfig });
  for (const method of ['GET', 'POST']) {
    expect((await fetch(url, { method })).status).toBe(503);
  }
});

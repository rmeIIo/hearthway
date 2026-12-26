import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import { createServer, start } from './index.js';
import { createLogger } from './logger.js';

const lines: string[] = [];
const server = createServer({
  logger: createLogger({ secrets: [], sink: (line) => lines.push(line) }),
});
let base: string;

beforeAll(async () => {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  server.close();
  await once(server, 'close');
});

test('GET /health returns ok', async () => {
  const res = await fetch(`${base}/health`);
  expect(res.status).toBe(200);
  expect(res.headers.get('content-type')).toBe('application/json');
  expect(await res.text()).toBe('{"status":"ok"}');
});

test('unknown path returns 404', async () => {
  const res = await fetch(`${base}/nope`);
  expect(res.status).toBe(404);
});

test('logs each request without query string or headers', async () => {
  lines.length = 0;
  await fetch(`${base}/nope?x=SEGREDO`, {
    headers: { authorization: 'Bearer SEGREDO' },
  });

  await vi.waitFor(() =>
    expect(lines.map((l) => JSON.parse(l))).toContainEqual(
      expect.objectContaining({
        msg: 'http.request',
        method: 'GET',
        path: '/nope',
        status: 404,
        duration_ms: expect.any(Number),
      }),
    ),
  );
  expect(lines.join('')).not.toContain('SEGREDO');
});

test('start() refuses an exposed host without the proxy flag', async () => {
  const out: string[] = [];
  const started = await start({ HEARTHWAY_HOST: '0.0.0.0' }, (line) =>
    out.push(line),
  );
  const { exitCode } = process;
  process.exitCode = undefined;

  expect(started).toBeUndefined();
  expect(exitCode).toBe(1);
  expect(out.map((l) => JSON.parse(l))).toEqual([
    expect.objectContaining({ level: 'error', msg: 'config.invalid' }),
  ]);
});

test('start() does not listen when the database cannot be opened', async () => {
  const out: string[] = [];
  // A file where the data directory should be.
  const started = await start(
    { HEARTHWAY_DATA_DIR: fileURLToPath(import.meta.url) },
    (line) => out.push(line),
  );
  const { exitCode } = process;
  process.exitCode = undefined;

  expect(started).toBeUndefined();
  expect(exitCode).toBe(1);
  expect(out.map((l) => JSON.parse(l))).toEqual([
    expect.objectContaining({ level: 'error', msg: 'database.startup_failed' }),
  ]);
});

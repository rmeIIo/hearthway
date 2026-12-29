import { once } from 'node:events';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { get, request } from 'node:http';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import { openDatabase } from '../db/open.js';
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

test('GET / serves index.html from the injected web root', async () => {
  const webRoot = mkdtempSync(join(tmpdir(), 'hw-web-'));
  writeFileSync(join(webRoot, 'index.html'), '<h1>Hearthway</h1>');
  const webServer = createServer({ webRoot });
  webServer.listen(0, '127.0.0.1');
  await once(webServer, 'listening');
  const { port } = webServer.address() as AddressInfo;

  const res = await fetch(`http://127.0.0.1:${port}/`);
  expect(await res.text()).toBe('<h1>Hearthway</h1>');

  webServer.close();
  await once(webServer, 'close');
  rmSync(webRoot, { recursive: true, force: true });
});

test('unknown path returns 404', async () => {
  const res = await fetch(`${base}/nope`);
  expect(res.status).toBe(404);
});

test('GET /api/openapi.json serves the spec, ignoring the query', async () => {
  const res = await fetch(`${base}/api/openapi.json?x=1`);

  expect(res.status).toBe(200);
  expect(res.headers.get('content-type')).toBe('application/json');
  expect(await res.json()).toMatchObject({
    openapi: '3.1.0',
    paths: expect.any(Object),
  });
});

test('GET /api/openapi.json is served to a foreign Host', async () => {
  const status = await new Promise((done) => {
    get(
      `${base}/api/openapi.json`,
      { headers: { host: 'evil.test' } },
      (res) => {
        res.resume();
        done(res.statusCode);
      },
    );
  });
  expect(status).toBe(200);
});

test('POST /api/persona/draft with a foreign Host returns 403', async () => {
  // fetch() does not let a test override Host.
  const status = await new Promise((done) => {
    request(
      `${base}/api/persona/draft`,
      { method: 'POST', headers: { host: 'evil.test' } },
      (res) => {
        res.resume();
        done(res.statusCode);
      },
    ).end();
  });
  expect(status).toBe(403);
});

test('POST /api/runs with a foreign Host returns 403', async () => {
  const root = mkdtempSync(join(tmpdir(), 'hw-runs-host-'));
  const db = openDatabase(root);
  const runNow = vi.fn(() => true);
  const runsServer = createServer({ db, runNow });
  runsServer.listen(0, '127.0.0.1');
  await once(runsServer, 'listening');
  const { port } = runsServer.address() as AddressInfo;

  const status = await new Promise((done) => {
    request(
      `http://127.0.0.1:${port}/api/runs`,
      {
        method: 'POST',
        headers: { host: 'evil.test', 'content-type': 'application/json' },
      },
      (res) => {
        res.resume();
        done(res.statusCode);
      },
    ).end('{}');
  });
  expect(status).toBe(403);
  expect(runNow).not.toHaveBeenCalled();

  runsServer.close();
  await once(runsServer, 'close');
  db.close();
  rmSync(root, { recursive: true, force: true });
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

test('start() creates a missing data directory', async () => {
  const root = mkdtempSync(join(tmpdir(), 'hw-start-'));
  const probe = createServer();
  probe.listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const { port } = probe.address() as AddressInfo;
  probe.close();
  await once(probe, 'close');

  const dataDir = join(root, 'nested', 'data');
  const started = await start(
    { HEARTHWAY_PORT: String(port), HEARTHWAY_DATA_DIR: dataDir },
    () => {},
  );
  expect(existsSync(dataDir)).toBe(true);

  await new Promise((done) => started?.close(done));
  rmSync(root, { recursive: true, force: true });
});

test.each([
  ['unconfigured', {}, false, true],
  [
    'configured',
    { LLM_BASE_URL: 'http://localhost:11434/v1', LLM_MODEL: 'm' },
    true,
    true,
  ],
  ['assist-disabled', { PERSONA_AI_ASSIST_ENABLED: 'false' }, false, false],
])(
  'start() reports an %s LLM in the log and status route',
  async (_name, env, configured, personaAssist) => {
    const root = mkdtempSync(join(tmpdir(), 'hw-llm-status-'));
    const probe = createServer();
    probe.listen(0, '127.0.0.1');
    await once(probe, 'listening');
    const { port } = probe.address() as AddressInfo;
    probe.close();
    await once(probe, 'close');

    const out: string[] = [];
    const started = await start(
      { ...env, HEARTHWAY_PORT: String(port), HEARTHWAY_DATA_DIR: root },
      (line) => out.push(line),
    );
    const url = `http://127.0.0.1:${port}/api/llm/status`;
    const status = await (await fetch(url)).json();
    // fetch() does not let a test override Host.
    const foreign = await new Promise((done) => {
      get(url, { headers: { host: 'evil.test' } }, (res) => {
        res.resume();
        done(res.statusCode);
      });
    });
    await new Promise((done) => started?.close(done));
    rmSync(root, { recursive: true, force: true });

    const warnings = out
      .map((l) => JSON.parse(l))
      .filter((l) => l.msg === 'llm.not_configured');
    expect(foreign).toBe(403);
    if (configured) {
      expect(status).toEqual({ configured: true, personaAssist });
      expect(warnings).toEqual([]);
    } else {
      const hint = expect.stringMatching(/LLM_BASE_URL.*LLM_MODEL/);
      expect(status).toEqual({ configured: false, hint, personaAssist });
      expect(warnings).toEqual([
        expect.objectContaining({ level: 'warn', hint }),
      ]);
    }
  },
);

// Root ignores directory permissions, so the check cannot fail there.
test.skipIf(process.getuid?.() === 0)(
  'start() refuses a data directory it cannot write',
  async () => {
    const root = mkdtempSync(join(tmpdir(), 'hw-readonly-'));
    const dataDir = join(root, 'data');
    mkdirSync(dataDir);
    chmodSync(dataDir, 0o500);
    const out: string[] = [];
    try {
      // Port 1 is never reached: the write check fails before listening.
      const started = await start(
        { HEARTHWAY_PORT: '1', HEARTHWAY_DATA_DIR: dataDir },
        (line) => out.push(line),
      );
      const { exitCode } = process;
      process.exitCode = undefined;

      expect(started).toBeUndefined();
      expect(exitCode).toBe(1);
      expect(out.map((l) => JSON.parse(l))).toEqual([
        expect.objectContaining({
          level: 'error',
          msg: 'data_dir.not_writable',
        }),
      ]);
    } finally {
      chmodSync(dataDir, 0o700);
      rmSync(root, { recursive: true, force: true });
    }
  },
);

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

test('start() does not listen when the data directory is a file', async () => {
  const out: string[] = [];
  // A file where the data directory should be: mkdir fails before the database opens.
  const started = await start(
    { HEARTHWAY_DATA_DIR: fileURLToPath(import.meta.url) },
    (line) => out.push(line),
  );
  const { exitCode } = process;
  process.exitCode = undefined;

  expect(started).toBeUndefined();
  expect(exitCode).toBe(1);
  expect(out.map((l) => JSON.parse(l))).toEqual([
    expect.objectContaining({ level: 'error', msg: 'data_dir.create_failed' }),
  ]);
});

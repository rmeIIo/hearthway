import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, expect, test, vi } from 'vitest';
import { runMigrations } from '../db/migrate.js';
import { openDatabase } from '../db/open.js';
import {
  createLlmClient,
  LlmLimitError,
  LlmOutputError,
  type LlmClient,
} from '../llm/client.js';
import { createLogger } from './logger.js';
import { createPersonaAssistRoutes } from './persona-assist-routes.js';

const dataDir = mkdtempSync(join(tmpdir(), 'hw-assist-'));
afterAll(() => rmSync(dataDir, { recursive: true, force: true }));

const output = { contact: {}, experiences: [], skills: [] };

async function post(
  body: string,
  {
    reply = async () => output,
    enabled = true,
    configured = true,
    type = 'application/json',
    client,
  }: {
    client?: LlmClient | null;
    reply?: () => Promise<unknown>;
    enabled?: boolean;
    configured?: boolean;
    type?: string;
  } = {},
) {
  const complete = vi.fn(reply);
  const lines: string[] = [];
  const handle = createPersonaAssistRoutes({
    dataDir,
    llm: client ?? (configured ? ({ complete } as unknown as LlmClient) : null),
    enabled,
    logger: createLogger({ secrets: [], sink: (line) => lines.push(line) }),
  });
  const server = createServer((req, res) => void handle(req, res));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  const res = await fetch(`http://127.0.0.1:${port}/api/persona/draft`, {
    method: 'POST',
    headers: { 'content-type': type },
    body,
  });
  const result = { status: res.status, body: await res.json() };
  server.close();
  return { ...result, complete, log: lines.join('') };
}

const valid = JSON.stringify({ text: 'SEGREDO' });

test('200 returns the draft', async () => {
  const res = await post(valid);
  expect(res.status).toBe(200);
  expect(res.body).toEqual({ draft: output });
  expect(res.complete).toHaveBeenCalledOnce();
});

test.each([
  ['invalid JSON', 400, '{"text":"SEGREDO'],
  ['no text', 400, '{}'],
  ['blank text', 400, '{"text":"  "}'],
  ['a long text', 413, JSON.stringify({ text: 'a'.repeat(20_001) })],
  ['a huge body', 413, JSON.stringify({ text: 'a'.repeat(70_000) })],
])('refuses %s with %i', async (_name, status, body) => {
  const res = await post(body);
  expect(res.status).toBe(status);
  expect(JSON.stringify(res.body)).not.toContain('SEGREDO');
  expect(res.complete).not.toHaveBeenCalled();
});

test.each([
  ['the flag is off', 404, { enabled: false }],
  ['there is no provider', 503, { configured: false }],
  ['the body is not JSON typed', 415, { type: 'text/plain' }],
])('when %s answers %i', async (_name, status, options) => {
  const res = await post(valid, options);
  expect(res.status).toBe(status);
  expect(res.complete).not.toHaveBeenCalled();
});

// The real client, so this proves that nothing reaches the provider.
test('409 without the accepted privacy notice, with no request', async () => {
  const db = openDatabase(dataDir);
  runMigrations(db, dataDir);
  const fetchImpl = vi.fn<typeof fetch>();
  const client = createLlmClient({
    config: {
      baseUrl: 'http://localhost:1/v1',
      apiKey: '',
      model: 'm',
      dailyCallLimit: 1,
    },
    secrets: [],
    db,
    logger: createLogger({ secrets: [], sink: () => {} }),
    fetchImpl,
  });
  const res = await post(valid, { client });
  db.close();

  expect(res.status).toBe(409);
  expect(res.body).toEqual({
    error: 'privacy_notice_required',
    notice: {
      provider: 'http://localhost:1/v1',
      model: 'm',
      system: expect.any(String),
      user: expect.stringContaining('SEGREDO'),
    },
  });
  expect(fetchImpl).not.toHaveBeenCalled();
});

test.each([
  [422, 'llm_output_invalid', new LlmOutputError('SEGREDO')],
  [429, 'llm_limit_reached', new LlmLimitError(1)],
  [500, 'internal_error', new Error('SEGREDO')],
])('answers %i %s without echoing', async (status, error, thrown) => {
  const res = await post(valid, {
    reply: async () => {
      throw thrown;
    },
  });
  expect(res.status).toBe(status);
  expect(res.body).toEqual({ error });
  expect(res.log).not.toContain('SEGREDO');
});

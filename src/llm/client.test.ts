import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { z } from 'zod';
import { runMigrations } from '../db/migrate.js';
import { openDatabase } from '../db/open.js';
import { createLogger } from '../server/logger.js';
import {
  createLlmClient,
  LlmConsentError,
  LlmHttpError,
  LlmLimitError,
  LlmOutputError,
  llmStatus,
} from './client.js';
import { disclosureOf, recordConsent } from './privacy.js';

const KEY = 'sk-SECRET-KEY';
const base = {
  baseUrl: 'http://localhost:11434/v1',
  apiKey: '',
  model: 'm1',
  dailyCallLimit: 200,
};
const request = {
  purpose: 'test',
  system: 'SYSTEM-PROMPT',
  user: 'USER-PROMPT',
  schema: z.object({ answer: z.string() }),
};

let root: string;
let db: DatabaseSync;
let lines: string[];

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'hw-llm-'));
  db = openDatabase(root);
  runMigrations(db, root, undefined, () => {});
  lines = [];
});

afterEach(() => {
  db.close();
  rmSync(root, { recursive: true, force: true });
});

const reply = (content: string) =>
  new Response(
    JSON.stringify({
      choices: [{ message: { content } }],
      usage: { prompt_tokens: 7, completion_tokens: 3 },
    }),
  );
const ok = () => reply('{"answer":"RESPONSE-TEXT"}');

const setup = (
  respond: () => Response = ok,
  config: Partial<typeof base> = {},
  now?: () => Date,
  consent = true,
) => {
  const fetchImpl = vi.fn<typeof fetch>(async () => respond());
  const merged = { ...base, ...config };
  if (consent) recordConsent(db, merged, new Date());
  const client = createLlmClient({
    config: merged,
    secrets: [merged.apiKey],
    db,
    logger: createLogger({
      secrets: [merged.apiKey],
      sink: (line) => lines.push(line),
    }),
    fetchImpl,
    now,
  });
  return { client: client!, fetchImpl };
};

test('unconfigured returns null, never fetches and names the variables', () => {
  for (const missing of [{ baseUrl: '' }, { model: '' }]) {
    const { client, fetchImpl } = setup(ok, missing);
    expect(client).toBeNull();
    expect(fetchImpl).not.toHaveBeenCalled();
  }
  expect(llmStatus({ ...base, model: '' })).toEqual({
    configured: false,
    hint: expect.stringMatching(/LLM_BASE_URL.*LLM_MODEL/),
  });
});

test('posts to chat/completions without Authorization when there is no key', async () => {
  const { client, fetchImpl } = setup(ok, { baseUrl: `${base.baseUrl}/` });

  await expect(client.complete(request)).resolves.toEqual({
    answer: 'RESPONSE-TEXT',
  });

  const [url, init] = fetchImpl.mock.calls[0]!;
  expect(url).toBe('http://localhost:11434/v1/chat/completions');
  expect(init?.method).toBe('POST');
  expect(init?.headers).not.toHaveProperty('authorization');
  expect(JSON.parse(init?.body as string)).toEqual({
    model: 'm1',
    messages: [
      { role: 'system', content: 'SYSTEM-PROMPT' },
      { role: 'user', content: 'USER-PROMPT' },
    ],
    temperature: 0,
    response_format: { type: 'json_object' },
  });
});

test('sends the key as a Bearer header', async () => {
  const { client, fetchImpl } = setup(ok, { apiKey: KEY });
  await client.complete(request);
  expect(fetchImpl.mock.calls[0]![1]?.headers).toHaveProperty(
    'authorization',
    `Bearer ${KEY}`,
  );
});

test('the limit blocks before fetch and resets on the next UTC day', async () => {
  let time = new Date('2026-01-01T23:59:59Z');
  const { client, fetchImpl } = setup(ok, { dailyCallLimit: 1 }, () => time);
  await client.complete(request);

  await expect(client.complete(request)).rejects.toThrow(LlmLimitError);
  expect(fetchImpl).toHaveBeenCalledTimes(1);

  time = new Date('2026-01-02T00:00:00Z');
  await client.complete(request);
  expect(fetchImpl).toHaveBeenCalledTimes(2);
});

test('a limit of 0 blocks every call', async () => {
  const { client, fetchImpl } = setup(ok, { dailyCallLimit: 0 });
  await expect(client.complete(request)).rejects.toThrow(LlmLimitError);
  expect(fetchImpl).not.toHaveBeenCalled();
});

test.each([
  [
    'HTTP error',
    () => new Response('PROVIDER-BODY', { status: 401 }),
    LlmHttpError,
  ],
  ['non-JSON body', () => new Response('PROVIDER-BODY'), LlmOutputError],
  ['empty choices', () => new Response('{"choices":[]}'), LlmOutputError],
  ['prose answer', () => reply('RESPONSE-TEXT'), LlmOutputError],
  ['missing field', () => reply('{"x":"RESPONSE-TEXT"}'), LlmOutputError],
  [
    'network error',
    () => {
      throw new TypeError(`bad header Bearer ${KEY}`);
    },
    Error,
  ],
])(
  '%s counts against the limit and leaks nothing',
  async (_name, respond, type) => {
    const { client } = setup(respond, { apiKey: KEY, dailyCallLimit: 1 });

    const error = await client.complete(request).catch((e: Error) => e);
    expect(error).toBeInstanceOf(type);
    await expect(client.complete(request)).rejects.toThrow(LlmLimitError);

    expect(lines).toHaveLength(1);
    expect(`${lines.join('')}${(error as Error).message}`).not.toMatch(
      /PROMPT|RESPONSE-TEXT|PROVIDER-BODY|SECRET/,
    );
  },
);

test('llm.call logs only metadata', async () => {
  const { client } = setup(ok, { apiKey: KEY });
  await client.complete(request);

  expect(lines.map((l) => JSON.parse(l))).toEqual([
    {
      time: expect.any(String),
      level: 'info',
      msg: 'llm.call',
      purpose: 'test',
      model: 'm1',
      status: 200,
      duration_ms: expect.any(Number),
      input_count: 7,
      output_count: 3,
    },
  ]);
});

const unconsented = (config: Partial<typeof base> = {}) =>
  setup(ok, config, undefined, false);
const calls = () => db.prepare('SELECT COUNT(*) AS n FROM llm_call').get()?.n;

test('without consent nothing is fetched or counted and the error carries the request', async () => {
  // The limit is already reached: consent is still what gets reported.
  const { client, fetchImpl } = unconsented({
    apiKey: KEY,
    dailyCallLimit: 0,
  });

  const error = await client.complete(request).catch((e: Error) => e);

  expect(error).toBeInstanceOf(LlmConsentError);
  expect(error).toMatchObject({
    purpose: 'test',
    provider: 'http://localhost:11434/v1',
    model: 'm1',
    system: 'SYSTEM-PROMPT',
    user: 'USER-PROMPT',
  });
  expect(JSON.stringify(error)).not.toContain(KEY);
  expect((error as Error).message).not.toMatch(/PROMPT|SECRET/);
  expect(fetchImpl).not.toHaveBeenCalled();
  expect(calls()).toBe(0);
  expect(lines).toEqual([]);
});

test('consent lets the call through until the model or base URL changes', async () => {
  const { client, fetchImpl } = setup();
  await client.complete(request);
  expect(fetchImpl).toHaveBeenCalledTimes(1);

  for (const change of [{ model: 'm2' }, { baseUrl: 'http://other/v1' }]) {
    const changed = unconsented(change);
    await expect(changed.client.complete(request)).rejects.toThrow(
      LlmConsentError,
    );
    expect(changed.fetchImpl).not.toHaveBeenCalled();
  }
  expect(calls()).toBe(1);
});

test('the disclosure drops credentials and query from the base URL', () => {
  const disclosure = disclosureOf({
    ...base,
    baseUrl: 'https://user:pass@api.example.com/v1/?key=abc',
  });
  expect(disclosure.provider).toBe('https://api.example.com/v1');
  expect(JSON.stringify(disclosure)).not.toMatch(/user|pass|key|abc/);
});

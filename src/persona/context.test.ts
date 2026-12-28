import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, expect, test } from 'vitest';
import { z } from 'zod';
import { runMigrations } from '../db/migrate.js';
import { openDatabase } from '../db/open.js';
import {
  createLlmClient,
  LlmConsentError,
  LlmHttpError,
} from '../llm/client.js';
import { recordConsent } from '../llm/privacy.js';
import { createLogger } from '../server/logger.js';
import { personaForPrompt } from './context.js';
import { loadPersona, type LoadedPersona } from './load.js';

const fixture = fileURLToPath(
  new URL('../../test/fixtures/persona/valid', import.meta.url),
);

let loaded: LoadedPersona;

beforeAll(async () => {
  loaded = await loadPersona(fixture);
});

const without = (...sensitive_fields: string[]) => {
  const data = structuredClone(loaded.data);
  data.persona.sensitive_fields = sensitive_fields;
  return personaForPrompt(data).persona!;
};

const strings = (value: unknown): string[] =>
  typeof value === 'string'
    ? [value]
    : Object.values((value ?? {}) as object).flatMap(strings);

// Read from sensitive_fields, so a new field is covered without editing this.
const sensitiveValues = () => {
  const values = loaded.sensitivePaths.flatMap((path) =>
    strings(
      path
        .split('.')
        .reduce<unknown>(
          (node, key) => (node as Record<string, unknown>)[key],
          loaded.data.persona,
        ),
    ),
  );
  expect(values.length).toBeGreaterThan(0);
  return values;
};

const expectClean = (text: string) => {
  for (const value of sensitiveValues()) {
    // Escaped as it would be inside a JSON string.
    expect(text).not.toContain(JSON.stringify(value).slice(1, -1));
  }
};

test('removes a scalar field and keeps its siblings', () => {
  const { contact } = without('contact.email');
  expect(contact).not.toHaveProperty('email');
  expect(contact?.phone).toBe(loaded.data.persona.contact.phone);
});

test('removes a whole group', () => {
  expect(without('contact')).not.toHaveProperty('contact');
});

test('removes array items by index', () => {
  expect(without('languages.0').languages).toEqual(['en']);
  expect(without('languages.0', 'languages.1').languages).toEqual([]);
});

test('ignores paths that do not exist', () => {
  const { sensitive_fields, ...rest } = loaded.data.persona;
  expect(sensitive_fields).not.toHaveLength(0);
  expect(without('contact.fax', 'nope.deeper', 'languages.9')).toEqual(rest);
});

test('an empty list only drops sensitive_fields', () => {
  const { sensitive_fields, ...rest } = loaded.data.persona;
  expect(sensitive_fields).not.toHaveLength(0);
  expect(without()).toEqual(rest);
});

test('does not change the input', () => {
  const before = structuredClone(loaded.data);
  personaForPrompt(loaded.data);
  expect(loaded.data).toEqual(before);
});

test('no sensitive value of the fixture reaches the output', () => {
  const output = personaForPrompt(loaded.data);
  expect(output.persona).not.toHaveProperty('sensitive_fields');
  expectClean(JSON.stringify(output));
});

test.each([
  { failure: 'HTTP 500', consent: true, error: LlmHttpError },
  { failure: 'missing consent', consent: false, error: LlmConsentError },
])('no sensitive value is logged on $failure', async ({ consent, error }) => {
  const root = mkdtempSync(join(tmpdir(), 'hw-context-'));
  const db = openDatabase(root);
  try {
    runMigrations(db, root, undefined, () => {});
    const config = {
      baseUrl: 'http://localhost:11434/v1',
      apiKey: '',
      model: 'm1',
      dailyCallLimit: 1,
    };
    if (consent) recordConsent(db, config);
    const lines: string[] = [];
    const logger = createLogger({ secrets: [], sink: (l) => lines.push(l) });
    const client = createLlmClient({
      config,
      secrets: [],
      db,
      logger,
      // A provider error body may echo personal data back.
      fetchImpl: async () =>
        new Response(sensitiveValues().join(' '), { status: 500 }),
    })!;

    const thrown: unknown = await client
      .complete({
        purpose: 'test',
        system: 'system',
        user: JSON.stringify(personaForPrompt(loaded.data)),
        schema: z.object({}),
      })
      .catch((e: unknown) => e);
    expect(thrown).toBeInstanceOf(error);
    // Logged the way the server logs a failed request.
    logger.error('http.request_failed', { error: String(thrown) });

    expectClean(lines.join('\n'));
    // LlmConsentError carries the prompt to the UI.
    if (thrown instanceof LlmConsentError) {
      expectClean(thrown.system + thrown.user);
    }
  } finally {
    db.close();
    rmSync(root, { recursive: true, force: true });
  }
});

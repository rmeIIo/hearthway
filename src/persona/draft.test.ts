import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { runMigrations } from '../db/migrate.js';
import { openDatabase } from '../db/open.js';
import {
  createLlmClient,
  LlmOutputError,
  type LlmClient,
} from '../llm/client.js';
import { recordConsent } from '../llm/privacy.js';
import { createLogger } from '../server/logger.js';
import { assistPersonaDraft } from './draft.js';

const EMAIL = 'ada@example.com';
const PHONE = '(41) 99999-0000';
const CPF = '123.456.789-09';
const TEXT = `Ada, ${EMAIL}, ${PHONE}, CPF ${CPF}. Acme, 2020: cut costs.`;

const output = {
  contact: {
    email: '[[EMAIL_1]]',
    phone: '[[PHONE_1]]',
    documents: '[[DOC_1]]',
    address: '[[ADDRESS_9]]',
  },
  experiences: [
    {
      company: 'Acme',
      role: { en: 'Developer' },
      period: { start: '2020-01', end: 'present' },
      bullets: [
        {
          text: { en: 'Sent [[EMAIL_1]] reports [[PHONE_7]]', pt: '[[DOC_1]]' },
          tags: ['ops'],
          origin: 'user',
          confirmed: true,
          metric: 42,
        },
      ],
    },
  ],
  skills: [{ name: 'SQL', level: 4, evidence: ['0.0', '5.5'] }],
};

function fake() {
  const requests: { system: string; user: string }[] = [];
  const llm: LlmClient = {
    async complete({ system, user, schema }) {
      requests.push({ system, user });
      return schema.parse(output);
    },
  };
  return { llm, requests };
}

test('sends no personal data and returns an unconfirmed draft', async () => {
  const { llm, requests } = fake();

  const draft = await assistPersonaDraft({ llm, text: TEXT });

  const sent = JSON.stringify(requests);
  for (const value of [EMAIL, PHONE, CPF]) expect(sent).not.toContain(value);
  expect(draft).toEqual({
    contact: { email: EMAIL, phone: PHONE, documents: CPF },
    experiences: [
      {
        slug: 'acme-2020-01',
        company: 'Acme',
        role: { en: 'Developer' },
        period: { start: '2020-01', end: 'present' },
        bullets: [
          {
            id: 'acme-2020-01-1',
            tags: ['ops'],
            text: { en: 'Sent reports' },
            metric: 'PENDING',
            origin: 'ai',
            confirmed: false,
          },
        ],
      },
    ],
    skills: [{ name: 'SQL', level: 4, evidence: ['acme-2020-01-1'] }],
  });
});

test('does not reuse a slug or bullet id of the current persona', async () => {
  const persona = {
    persona: { contact: {} },
    experiences: [
      { slug: 'acme-2020-01', bullets: [{ id: 'acme-2020-01-2-1' }] },
    ],
  } as unknown as Parameters<typeof assistPersonaDraft>[0]['persona'];

  const { experiences } = await assistPersonaDraft({
    llm: fake().llm,
    persona,
    text: TEXT,
  });

  expect(experiences[0].slug).toBe('acme-2020-01-2');
  expect(experiences[0].bullets[0].id).toBe('acme-2020-01-2-2');
});

test('output outside the schema is an LlmOutputError', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'hw-draft-'));
  const db = openDatabase(dir);
  runMigrations(db, dir);
  const config = {
    baseUrl: 'http://localhost:11434/v1',
    apiKey: '',
    model: 'm',
    dailyCallLimit: 5,
  };
  recordConsent(db, config);
  const llm = createLlmClient({
    config,
    secrets: [],
    db,
    logger: createLogger({ secrets: [], sink: () => {} }),
    fetchImpl: async () =>
      Response.json({ choices: [{ message: { content: '{"skills":1}' } }] }),
  })!;

  await expect(assistPersonaDraft({ llm, text: TEXT })).rejects.toThrow(
    LlmOutputError,
  );
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import type { SearchProfile } from '../search-profiles/store.js';
import { runConnectorContract } from './contract.js';
import {
  JobCandidateSchema,
  RateLimitError,
  SourcePolicySchema,
  type Connector,
  type JobCandidate,
  type ReplayResponse,
} from './types.js';

const fixture = (name: string) =>
  fileURLToPath(
    new URL(`../../test/fixtures/connectors/fake/${name}`, import.meta.url),
  );

// A computed path keeps the fixture outside tsc's rootDir (`src`).
const { connector, FAKE_URL } = (await import(fixture('connector.ts'))) as {
  connector: Connector;
  FAKE_URL: string;
};
const recorded = { [FAKE_URL]: readFileSync(fixture('response.json'), 'utf8') };

const search: SearchProfile = {
  id: 1,
  keyword: 'developer',
  location: null,
  experience_levels: [],
  remote: true,
  source_ids: ['fake'],
  enabled: true,
};

const policy = connector.policy;
const job: JobCandidate = {
  title: 'Developer',
  company: 'Acme',
  location: null,
  apply_url: 'https://jobs.example.com/1',
  description: null,
};

const run = (
  changes: Partial<Connector>,
  responses: Record<string, string | ReplayResponse> = recorded,
) => runConnectorContract({ ...connector, ...changes }, search, responses);
const returning = (changes: Partial<JobCandidate>) =>
  run({ collect: async () => [{ ...job, ...changes }] });

describe('schemas', () => {
  test.each(['minIntervalSeconds', 'dailyLimit', 'attribution'] as const)(
    'a policy without %s is rejected',
    (key) => {
      const partial: Record<string, unknown> = { ...policy };
      delete partial[key];
      expect(SourcePolicySchema.safeParse(partial).success).toBe(false);
    },
  );

  test('a null attribution is accepted', () => {
    expect(
      SourcePolicySchema.safeParse({ ...policy, attribution: null }).success,
    ).toBe(true);
  });

  test('a job may have no location and no description', () => {
    expect(JobCandidateSchema.safeParse(job).success).toBe(true);
  });
});

describe('contract harness', () => {
  test('returns the recorded jobs', async () => {
    const jobs = await run({});
    expect(jobs.map((j) => j.title)).toEqual([
      'Backend Developer',
      'Platform Engineer',
      'Platform Engineer (repost)',
    ]);
  });

  test('accepts an empty recorded response', async () => {
    await expect(run({}, { [FAKE_URL]: '[]' })).resolves.toEqual([]);
  });

  test('fails on a recorded body that is not JSON', async () => {
    await expect(run({}, { [FAKE_URL]: '<html>' })).rejects.toThrow(/JSON/);
  });

  test.each([
    { dailyLimit: 0 },
    { minIntervalSeconds: -1 },
    { attribution: undefined },
  ])('fails on an invalid policy %o', async (changes) => {
    await expect(
      run({ policy: { ...policy, ...changes } as Connector['policy'] }),
    ).rejects.toThrow('invalid policy of fake');
  });

  test('fails on an empty title', async () => {
    await expect(returning({ title: '' })).rejects.toThrow('title');
  });

  test.each(['ftp://jobs.example.com/1', 'not a url'])(
    'fails on the apply_url %s',
    async (apply_url) => {
      await expect(returning({ apply_url })).rejects.toThrow('apply_url');
    },
  );

  test('fails on an unrecorded URL', async () => {
    await expect(run({}, {})).rejects.toThrow(
      `unrecorded request: ${FAKE_URL}`,
    );
  });

  test.each([429, 999, 403])(
    'rejects with RateLimitError on a recorded %i',
    async (status) => {
      const error = await run({}, { [FAKE_URL]: { status } }).catch(
        (e: unknown) => e,
      );
      expect(error).toBeInstanceOf(RateLimitError);
      expect(error).toMatchObject({ sourceId: 'fake', status });
    },
  );

  test('a block is not recorded as a violation', async () => {
    await expect(
      run(
        {
          collect: async (_search, ctx) => {
            await ctx.fetchText(FAKE_URL).catch(() => {});
            return [];
          },
        },
        { [FAKE_URL]: { status: 429 } },
      ),
    ).resolves.toEqual([]);
  });

  test('fails on another recorded non-2xx status', async () => {
    await expect(run({}, { [FAKE_URL]: { status: 500 } })).rejects.toThrow(
      'HTTP 500',
    );
  });

  test('returns the body of a recorded 200', async () => {
    await expect(
      run({}, { [FAKE_URL]: { status: 200, body: '[]' } }),
    ).resolves.toEqual([]);
  });

  test('fails on a call to the global fetch, even if caught', async () => {
    await expect(
      run({
        collect: async () => {
          try {
            await globalThis.fetch(FAKE_URL);
          } catch {
            // A connector hiding the failure must still fail.
          }
          return [];
        },
      }),
    ).rejects.toThrow('called the global fetch');
  });

  test('fails on an unrecorded URL the connector caught', async () => {
    await expect(
      run({
        collect: async (_search, ctx) => {
          await ctx.fetchText('https://fake.example.com/other').catch(() => {});
          return [];
        },
      }),
    ).rejects.toThrow('unrecorded request');
  });

  test('restores the global fetch after success and failure', async () => {
    const realFetch = globalThis.fetch;
    await run({});
    expect(globalThis.fetch).toBe(realFetch);
    await expect(run({}, {})).rejects.toThrow();
    expect(globalThis.fetch).toBe(realFetch);
  });
});

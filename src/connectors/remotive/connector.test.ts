import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import type { SearchProfile } from '../../search-profiles/store.js';
import { runConnectorContract } from '../contract.js';
import { RateLimitError, type ReplayResponse } from '../types.js';
import { remotiveConnector } from './index.js';

const base = 'https://remotive.com/api/remote-jobs';
const url = `${base}?search=developer`;
const search: SearchProfile = {
  id: 1,
  keyword: 'developer',
  location: null,
  experience_levels: [],
  remote: false,
  source_ids: ['remotive'],
  enabled: true,
};
const item = {
  title: 'Backend Developer',
  company_name: 'Acme',
  candidate_required_location: 'Worldwide',
  url: 'https://remotive.com/remote-jobs/software-dev/example-1',
  description: '<p>Build <b>APIs</b> &amp; services.</p>',
};

const replay = (response: string | ReplayResponse) =>
  runConnectorContract(remotiveConnector(), search, { [url]: response });
const returning = (...jobs: object[]) => replay(JSON.stringify({ jobs }));

describe('remotiveConnector', () => {
  test('passes the contract on the recorded response', async () => {
    const response = readFileSync(
      new URL(
        '../../../test/fixtures/connectors/remotive/response.json',
        import.meta.url,
      ),
      'utf8',
    );
    await expect(replay(response)).resolves.toEqual([
      {
        title: 'Backend Developer',
        company: 'Acme',
        location: 'Worldwide',
        apply_url:
          'https://remotive.com/remote-jobs/software-dev/backend-developer-1',
        description: expect.stringContaining('APIs & services.'),
      },
      {
        title: 'Platform Engineer',
        company: 'Globex',
        location: null,
        apply_url:
          'https://remotive.com/remote-jobs/software-dev/platform-engineer-2',
        description: 'Run the platform.',
      },
    ]);
  });

  test('makes no call for a blank keyword', async () => {
    await expect(
      runConnectorContract(
        remotiveConnector(),
        { ...search, keyword: '  ' },
        {},
      ),
    ).resolves.toEqual([]);
  });

  test('encodes the keyword and ignores location and remote', async () => {
    await expect(
      runConnectorContract(
        remotiveConnector(),
        {
          ...search,
          keyword: ' C++ & Ação ',
          location: 'Springfield',
          remote: true,
        },
        { [`${base}?search=C%2B%2B+%26+A%C3%A7%C3%A3o`]: '{"jobs":[]}' },
      ),
    ).resolves.toEqual([]);
  });

  test('turns an HTML description into text', async () => {
    await expect(returning(item)).resolves.toEqual([
      {
        title: 'Backend Developer',
        company: 'Acme',
        location: 'Worldwide',
        apply_url: item.url,
        description: 'Build APIs & services.',
      },
    ]);
  });

  test('uses null for an empty location and description', async () => {
    await expect(
      returning({ ...item, candidate_required_location: '', description: '' }),
    ).resolves.toMatchObject([{ location: null, description: null }]);
  });

  test.each(['{}', '{"jobs":{}}', 'null'])(
    'fails on a response without a job list: %s',
    async (body) => {
      await expect(replay(body)).rejects.toThrow(
        'Remotive: resposta sem lista de vagas',
      );
    },
  );

  test.each([429, 403])(
    'rejects with RateLimitError on a %i',
    async (status) => {
      const error = await replay({ status }).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(RateLimitError);
      expect(error).toMatchObject({ sourceId: 'remotive', status });
    },
  );
});

import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import type { SearchProfile } from '../../search-profiles/store.js';
import { runConnectorContract } from '../contract.js';
import { RateLimitError, type ReplayResponse } from '../types.js';
import { linkedinConnector } from './index.js';
import { parseSearchPage } from './parse.js';

const base =
  'https://www.linkedin.com/jobs-guest/jobs/api/seeMoreJobPostings/search';
const search: SearchProfile = {
  id: 1,
  keyword: 'developer',
  location: null,
  experience_levels: [],
  remote: false,
  source_ids: ['linkedin'],
  enabled: true,
};
const url = `${base}?keywords=developer&start=0`;
const recorded = { [url]: '<ul></ul>' };

const setup = () => {
  const clock = { time: 0 };
  const delays: number[] = [];
  const connector = linkedinConnector({
    now: () => clock.time,
    sleep: async (ms) => {
      delays.push(ms);
      clock.time += ms;
    },
  });
  return { connector, clock, delays };
};

describe('linkedinConnector', () => {
  test('starts calls at least the minimum interval apart', async () => {
    const { connector, clock, delays } = setup();
    const run = () => runConnectorContract(connector, search, recorded);

    await run();
    expect(delays).toEqual([]);
    clock.time += 5000;
    await run();
    expect(delays).toEqual([55000]);
    clock.time += 60000;
    await run();
    expect(delays).toEqual([55000, 0]);
  });

  test('keeps a low volume and pace', () => {
    expect(setup().connector).toMatchObject({
      policy: { minIntervalSeconds: 60, dailyLimit: 30 },
      runLimit: 5,
    });
  });

  test('asks for a browser user agent', () => {
    expect(setup().connector.userAgent).toMatch(/^Mozilla\/5\.0/);
  });

  test('makes no call for a blank keyword', async () => {
    const { connector } = setup();
    await expect(
      runConnectorContract(connector, { ...search, keyword: '  ' }, {}),
    ).resolves.toEqual([]);
  });

  test.each<[Partial<SearchProfile>, string]>([
    [
      { keyword: 'C++ & Go', location: 'São Paulo' },
      'keywords=C%2B%2B+%26+Go&location=S%C3%A3o+Paulo&start=0',
    ],
    [{ remote: true }, 'keywords=developer&f_WT=2&start=0'],
  ])('builds the URL for %o', async (changes, query) => {
    const { connector } = setup();
    await expect(
      runConnectorContract(
        connector,
        { ...search, ...changes },
        { [`${base}?${query}`]: '' },
      ),
    ).resolves.toEqual([]);
  });
});

const fixture = (name: string) =>
  readFileSync(
    new URL(
      `../../../test/fixtures/connectors/linkedin/${name}`,
      import.meta.url,
    ),
    'utf8',
  );
const replay = (response: string | ReplayResponse) =>
  runConnectorContract(setup().connector, search, { [url]: response });
const candidate = (title: string, company: string, apply_url: string) => ({
  title,
  company,
  apply_url,
  description: null,
});
const expected = [
  {
    ...candidate(
      'Backend Developer',
      'Acme',
      'https://pt.linkedin.com/jobs/view/example-1',
    ),
    location: 'Springfield',
  },
  {
    ...candidate(
      'Platform Engineer',
      'Globex',
      'https://www.linkedin.com/jobs/view/example-2',
    ),
    location: 'Shelbyville',
  },
  {
    ...candidate(
      'Data Engineer',
      'Initech & Sons',
      'https://www.linkedin.com/jobs/view/example-3',
    ),
    location: null,
  },
];

describe('linkedinConnector on recorded responses', () => {
  test('reads the captured search page', async () => {
    await expect(replay(fixture('search.html'))).resolves.toEqual(expected);
  });

  test('yields one candidate per canonical URL', async () => {
    const page = fixture('search.html');
    await expect(replay(page + page)).resolves.toEqual(expected);
  });

  test('drops and counts masked titles and foreign hosts', async () => {
    const page = fixture('malformed.html');
    await expect(replay(page)).resolves.toMatchObject([
      { title: 'Backend Developer' },
    ]);
    expect(parseSearchPage(page).dropped).toBe(2);
  });

  test('rejects a block page with an explicit message', async () => {
    await expect(replay(fixture('block-page.html'))).rejects.toThrow(
      'LinkedIn returned a block page',
    );
  });

  test('returns no jobs for an empty results page', async () => {
    await expect(replay(fixture('empty.html'))).resolves.toEqual([]);
  });

  test.each([
    (JSON.parse(fixture('rate-limited.json')) as ReplayResponse).status,
    999,
    403,
  ])('rejects with RateLimitError on a %i', async (status) => {
    const error = await replay({ status }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(RateLimitError);
    expect(error).toMatchObject({ sourceId: 'linkedin', status });
  });
});

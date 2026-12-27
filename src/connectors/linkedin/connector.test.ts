import { describe, expect, test } from 'vitest';
import type { SearchProfile } from '../../search-profiles/store.js';
import { runConnectorContract } from '../contract.js';
import { linkedinConnector } from './index.js';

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
    expect(delays).toEqual([15000]);
    clock.time += 60000;
    await run();
    expect(delays).toEqual([15000, 0]);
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

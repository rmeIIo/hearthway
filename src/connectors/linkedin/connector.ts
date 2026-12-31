// LinkedIn guest search: no login, best effort, it can change or block anytime.
import { setTimeout } from 'node:timers/promises';
import type { Connector } from '../types.js';
import { parseSearchPage } from './parse.js';

const SEARCH_URL =
  'https://www.linkedin.com/jobs-guest/jobs/api/seeMoreJobPostings/search';

// One instance must not run two `collect` calls at once: the interval would
// not hold. The collection pipeline serializes each source.
export function linkedinConnector({
  now = () => performance.now(),
  sleep = (ms: number): Promise<void> => setTimeout(ms),
}: {
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
} = {}): Connector {
  const policy = {
    minIntervalSeconds: 60,
    dailyLimit: 30,
    attribution: 'LinkedIn (best effort)',
  };
  let lastStart: number | undefined;

  return {
    id: 'linkedin',
    policy,
    userAgent:
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36',
    queue: true,
    runLimit: 5,
    async collect(search, ctx) {
      const keywords = search.keyword.trim();
      if (!keywords) return [];
      if (lastStart !== undefined) {
        const wait = policy.minIntervalSeconds * 1000 - (now() - lastStart);
        await sleep(Math.max(0, wait));
      }
      lastStart = now();

      const params = new URLSearchParams({ keywords });
      if (search.location) params.set('location', search.location);
      if (search.remote) params.set('f_WT', '2');
      params.set('start', '0');
      const html = await ctx.fetchText(`${SEARCH_URL}?${params}`);
      return parseSearchPage(html).jobs;
    },
  };
}

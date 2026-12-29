import { visibleText } from '../html.js';
import type { Connector } from '../types.js';

const API_URL = 'https://remotive.com/api/remote-jobs';

interface Item {
  title: string;
  company_name: string;
  candidate_required_location?: string | null;
  url: string;
  description?: string | null;
}

// Remote jobs only, so the location and remote options of a search are ignored.
export function remotiveConnector(): Connector {
  return {
    id: 'remotive',
    // From https://github.com/remotive-com/remote-jobs-api, read 2026-12-29:
    // - requests above 2 per minute are blocked (60 s keeps a margin);
    // - "we advise max. 4 times a day";
    // - link back to the job URL on Remotive and name Remotive as the source,
    //   or API access is terminated. Do not submit the jobs to other sites.
    // Listings are delayed by 24 hours.
    policy: {
      minIntervalSeconds: 60,
      dailyLimit: 4,
      attribution: 'Remotive (https://remotive.com)',
    },
    async collect(search, ctx) {
      const keyword = search.keyword.trim();
      if (!keyword) return [];

      const params = new URLSearchParams({ search: keyword });
      const body = JSON.parse(await ctx.fetchText(`${API_URL}?${params}`)) as {
        jobs?: unknown;
      } | null;
      if (!Array.isArray(body?.jobs)) {
        throw new Error('Remotive: resposta sem lista de vagas');
      }
      return (body.jobs as Item[]).map((item) => ({
        title: item.title,
        company: item.company_name,
        location: item.candidate_required_location || null,
        apply_url: item.url,
        description: visibleText(item.description ?? '') || null,
      }));
    },
  };
}

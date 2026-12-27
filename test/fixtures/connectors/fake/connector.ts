import type { Connector } from '../../../../src/connectors/types.js';

export const FAKE_URL = 'https://fake.example.com/jobs';

interface Item {
  position: string;
  employer: string;
  city: string | null;
  link: string;
  body: string | null;
}

export const connector: Connector = {
  id: 'fake',
  policy: { minIntervalSeconds: 60, dailyLimit: 100, attribution: null },
  async collect(_search, ctx) {
    const items = JSON.parse(await ctx.fetchText(FAKE_URL)) as Item[];
    return items.map((item) => ({
      title: item.position,
      company: item.employer,
      location: item.city,
      apply_url: item.link,
      description: item.body,
    }));
  },
};

# Connector guide

A connector collects jobs from one source. This guide builds a connector called
`example`; replace the name and the URL with your own. The only real connector
today is LinkedIn
([`src/connectors/linkedin/connector.ts`](../src/connectors/linkedin/connector.ts)).

Before you write one, check that the source's terms allow it, and note its rate
limits.

## The interface

From [`src/connectors/types.ts`](../src/connectors/types.ts):

```ts
export interface Connector {
  id: string;
  policy: {
    minIntervalSeconds: number;
    dailyLimit: number;
    attribution: string | null;
  };
  userAgent?: string;
  queue?: boolean;
  collect(search: SearchProfile, ctx: ConnectorContext): Promise<JobCandidate[]>;
  describe?(job: JobCandidate, ctx: ConnectorContext): Promise<string | null>;
}
```

- `id` is stored with every job and used in settings and search profiles. Use
  lowercase letters, digits and underscores. `manual` is taken.
- `collect` returns the jobs for one search profile. `search` has `keyword`,
  `location` (or `null`), `remote`, `experience_levels`, `source_ids`, `enabled`
  and `id`. Use what the source supports.
- `userAgent` is optional: it is sent instead of `hearthway-connector`.
- `queue` is optional: see [Policy and limits](#policy-and-limits).
- `describe` is optional, for sources whose listing has no description. Without
  a description a job is not scored.
- `ctx.fetchText(url)` is the **only** I/O allowed. Do not call `fetch`
  yourself. It sends a GET, returns the body as text, times out after 15 seconds
  and throws on a non-2xx status.

Each job returned by `collect` has exactly these fields, no more:

| Field | Value |
|---|---|
| `title` | Text, not empty. |
| `company` | Text, not empty. |
| `location` | Text or `null`. |
| `apply_url` | An `http` or `https` URL. |
| `description` | Plain text or `null`. |

An invalid job is skipped and reported in the run; the others are kept.
[`src/connectors/html.ts`](../src/connectors/html.ts) has helpers to turn HTML
into text.

## Policy and limits

| Field | Valid values | Meaning |
|---|---|---|
| `minIntervalSeconds` | Whole number, 0 or more. | Least time between two `collect` calls. |
| `dailyLimit` | Whole number, 1 or more. | Most `collect` calls per day (UTC). |
| `attribution` | Text or `null`. | Credit the source requires. Declared only: the app does not display it yet. |

The pipeline ([`src/collection/pipeline.ts`](../src/collection/pipeline.ts))
enforces the first two before each `collect` call, across all search profiles and
restarts:

- A call over a limit is **skipped, not delayed**: the run shows `daily-limit`
  or `min-interval` for that profile. So if two profiles use the same source, the
  second one in a run is skipped when it comes within the interval of the first.
- With `queue: true` the run instead waits out the interval before each call,
  and starts with the profiles collected longest ago. `daily-limit` and blocks
  still skip.
- A failing `collect` is tried up to 3 times, waiting at least the interval, and
  each try counts.
- `describe` is called only for new jobs that passed the pre-filter and have no
  description. These calls are **not** counted or paced: if the source has a
  limit, your `describe` must wait by itself.

### Blocks

`ctx.fetchText` throws `RateLimitError` on HTTP 403, 429 or 999. Do not catch it.
The pipeline does not retry it and makes no further calls to that source for
`retryAfter` seconds, or 60 minutes without it, across runs.

If a source reports a block some other way, such as a login page with status 200,
throw it yourself: `throw new RateLimitError('example', 429)`.

## Write the connector

Create `src/connectors/example/connector.ts`:

```ts
import type { Connector } from '../types.js';

const URL_BASE = 'https://jobs.example.com/api/jobs';

interface Item {
  position: string;
  employer: string;
  city: string | null;
  link: string;
  body: string | null;
}

export function exampleConnector(): Connector {
  return {
    id: 'example',
    policy: { minIntervalSeconds: 60, dailyLimit: 100, attribution: null },
    async collect(search, ctx) {
      const params = new URLSearchParams({ q: search.keyword });
      const items = JSON.parse(
        await ctx.fetchText(`${URL_BASE}?${params}`),
      ) as Item[];
      return items.map((item) => ({
        title: item.position,
        company: item.employer,
        location: item.city,
        apply_url: item.link,
        description: item.body,
      }));
    },
  };
}
```

If the source returns something unexpected, throw: an empty list would look like
"no jobs".

## Test it with recorded responses

Tests never use the network. Save a response from the source in
`test/fixtures/connectors/example/response.json`, and replace every real person,
company and address with fictional data. The connector above reads the same shape
as
[`test/fixtures/connectors/fake/response.json`](../test/fixtures/connectors/fake/response.json),
so you can copy that file to try it.

Create `src/connectors/example/connector.test.ts`:

```ts
import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import type { SearchProfile } from '../../search-profiles/store.js';
import { runConnectorContract } from '../contract.js';
import { RateLimitError } from '../types.js';
import { exampleConnector } from './connector.js';

const url = 'https://jobs.example.com/api/jobs?q=developer';
const response = readFileSync(
  new URL(
    '../../../test/fixtures/connectors/example/response.json',
    import.meta.url,
  ),
  'utf8',
);
const search: SearchProfile = {
  id: 1,
  keyword: 'developer',
  location: null,
  experience_levels: [],
  remote: false,
  source_ids: ['example'],
  enabled: true,
};

test('returns the recorded jobs', async () => {
  const jobs = await runConnectorContract(exampleConnector(), search, {
    [url]: response,
  });
  expect(jobs.map((job) => job.title)).toContain('Backend Developer');
});

test('reports a block', async () => {
  await expect(
    runConnectorContract(exampleConnector(), search, {
      [url]: { status: 429 },
    }),
  ).rejects.toThrow(RateLimitError);
});
```

`runConnectorContract` ([`src/connectors/contract.ts`](../src/connectors/contract.ts))
checks the policy and every returned job, and fails on a URL you did not record,
a non-2xx response that is not a block, or a call to the global `fetch`. A
recorded value is either the body or `{ status, body }`. The underlying
`replayFetch` gives you the same fake `ctx`, for example to test `describe`,
which the contract does not call. More cases are in
[`src/connectors/contract.test.ts`](../src/connectors/contract.test.ts).

```sh
npx vitest run src/connectors/example
```

## Register it

Add it to the `connectors` list passed to `startScheduler` in
[`src/server/index.ts`](../src/server/index.ts):

```ts
import { exampleConnector } from '../connectors/example/connector.js';

// ...
connectors: [linkedinConnector(), exampleConnector()],
```

Every source is off by default. To use it:

1. Set `SOURCE_EXAMPLE_ENABLED=true` (`SOURCE_<ID>_ENABLED`, in upper case).
2. Create a search profile with `example` in **Sources**.
3. Restart. Collection runs on the schedule (`COLLECTION_SCHEDULE`, see the
   [install guide](install.md#configuration)). A valid persona is required.

Before you open a pull request, run `npm run lint`, `npm test` and
`npm run build`.

import { z } from 'zod';
import type { SearchProfile } from '../search-profiles/store.js';
import {
  JobCandidateSchema,
  RateLimitError,
  SourcePolicySchema,
  type Connector,
  type ConnectorContext,
  type JobCandidate,
  type ReplayResponse,
} from './types.js';

const BLOCK_STATUSES = [403, 429, 999];

export function replayFetch(
  recorded: Record<string, string | ReplayResponse>,
  sourceId: string,
): ConnectorContext {
  return {
    async fetchText(url) {
      if (!Object.hasOwn(recorded, url)) {
        throw new Error(`unrecorded request: ${url}`);
      }
      const entry = recorded[url];
      if (typeof entry === 'string') return entry;
      const { status, body = '' } = entry;
      if (BLOCK_STATUSES.includes(status)) {
        throw new RateLimitError(sourceId, status);
      }
      if (status < 200 || status > 299) {
        throw new Error(`HTTP ${status} from ${url}`);
      }
      return body;
    },
  };
}

function parse<T>(schema: z.ZodType<T>, value: unknown, label: string): T {
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  throw new Error(`invalid ${label}:\n${z.prettifyError(result.error)}`);
}

export async function runConnectorContract(
  connector: Connector,
  search: SearchProfile,
  recorded: Record<string, string | ReplayResponse>,
): Promise<JobCandidate[]> {
  parse(SourcePolicySchema, connector.policy, `policy of ${connector.id}`);

  // Violations are remembered, so a connector cannot hide one with a catch.
  let violation: unknown;
  const replay = replayFetch(recorded, connector.id);
  const ctx: ConnectorContext = {
    fetchText: (url) =>
      replay.fetchText(url).catch((error: unknown) => {
        // A block is the source's doing, not the connector's.
        if (!(error instanceof RateLimitError)) violation ??= error;
        throw error;
      }),
  };
  // ponytail: swaps a process-wide global, so do not run two of these at once.
  const realFetch = globalThis.fetch;
  globalThis.fetch = () => {
    const error = new Error(`${connector.id} called the global fetch`);
    violation ??= error;
    throw error;
  };
  let jobs: JobCandidate[];
  try {
    jobs = await connector.collect(search, ctx);
  } finally {
    globalThis.fetch = realFetch;
  }
  if (violation) throw violation;

  return jobs.map((job, i) => parse(JobCandidateSchema, job, `job #${i}`));
}

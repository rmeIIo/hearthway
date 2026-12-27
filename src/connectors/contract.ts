import { z } from 'zod';
import type { SearchProfile } from '../search-profiles/store.js';
import {
  JobCandidateSchema,
  SourcePolicySchema,
  type Connector,
  type ConnectorContext,
  type JobCandidate,
} from './types.js';

export function replayFetch(
  recorded: Record<string, string>,
): ConnectorContext {
  return {
    async fetchText(url) {
      if (!Object.hasOwn(recorded, url)) {
        throw new Error(`unrecorded request: ${url}`);
      }
      return recorded[url];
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
  recorded: Record<string, string>,
): Promise<JobCandidate[]> {
  parse(SourcePolicySchema, connector.policy, `policy of ${connector.id}`);

  // Violations are remembered, so a connector cannot hide one with a catch.
  let violation: unknown;
  const replay = replayFetch(recorded);
  const ctx: ConnectorContext = {
    fetchText: (url) =>
      replay.fetchText(url).catch((error: unknown) => {
        violation ??= error;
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

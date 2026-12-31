import { z } from 'zod';
import type { SearchProfile } from '../search-profiles/store.js';

export const JobCandidateSchema = z.strictObject({
  title: z.string().min(1),
  company: z.string().min(1),
  location: z.string().nullable(),
  apply_url: z.url({ protocol: /^https?$/ }),
  description: z.string().nullable(),
});

// No defaults: a connector must state all three.
export const SourcePolicySchema = z.strictObject({
  minIntervalSeconds: z.int().min(0),
  dailyLimit: z.int().min(1),
  // null means no attribution is required.
  attribution: z.string().nullable(),
});

export type JobCandidate = z.infer<typeof JobCandidateSchema>;
export type SourcePolicy = z.infer<typeof SourcePolicySchema>;

// HTTP statuses that mean the source blocked us.
export const BLOCK_STATUSES = [403, 429, 999];

// The source blocked or throttled us; `retryAfter` is in seconds.
export class RateLimitError extends Error {
  constructor(
    readonly sourceId: string,
    readonly status: number,
    readonly retryAfter?: number,
  ) {
    super(`${sourceId} blocked the request with HTTP ${status}`);
    this.name = 'RateLimitError';
  }
}

export type ReplayResponse = { status: number; body?: string };

export interface ConnectorContext {
  // The only I/O a connector may do; it must not call the global fetch.
  fetchText(url: string): Promise<string>;
}

export interface Connector {
  id: string;
  policy: SourcePolicy;
  // Sent instead of `hearthway-connector`.
  userAgent?: string;
  // Collect every profile: wait out the interval instead of skipping, and
  // start with the profiles collected longest ago.
  queue?: boolean;
  // Most `collect` calls in one run, retries included.
  runLimit?: number;
  collect(
    search: SearchProfile,
    ctx: ConnectorContext,
  ): Promise<JobCandidate[]>;
  // For sources whose listing has no description; called for approved jobs only.
  describe?(job: JobCandidate, ctx: ConnectorContext): Promise<string | null>;
}

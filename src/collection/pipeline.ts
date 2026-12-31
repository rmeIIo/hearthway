import { join } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import type { DatabaseSync } from 'node:sqlite';
import { createHttpContext } from '../connectors/http.js';
import {
  JobCandidateSchema,
  RateLimitError,
  type Connector,
  type ConnectorContext,
  type JobCandidate,
} from '../connectors/types.js';
import { findJobId, upsertJob } from '../jobs/dedup.js';
import { reconcileSource } from './closed.js';
import { matchJob, type MatchSettings } from '../match/engine.js';
import { loadPersona } from '../persona/load.js';
import type { Preferences } from '../persona/schema.js';
import { prefilter, recordDiscard } from '../prefilter/prefilter.js';
import {
  listActiveSearchProfiles,
  type SearchProfile,
} from '../search-profiles/store.js';
import { detectLang } from './lang.js';
import { withRetry } from './retry.js';

type SkipReason = 'min-interval' | 'daily-limit' | 'run-limit' | 'blocked';

// Cooldowns of a block without a Retry-After, by how many came in a row since
// the last successful search; the last one is the cap.
const BLOCK_SECONDS = [1, 4, 12, 24].map((hours) => hours * 60 * 60);

class SourceLimitError extends Error {
  constructor(readonly reason: SkipReason) {
    super(reason);
    this.name = 'SourceLimitError';
  }
}

export interface SourceSummary {
  profile_id: number;
  source_id: string;
  status: 'ok' | 'failed';
  attempts: number;
  found: number;
  new: number;
  duplicates: number;
  discarded: number;
  approved: number;
  matched?: number;
  skipped?: SkipReason;
  // A blocked source, or one out of run budget, has one entry: how many
  // profiles it stands for.
  skippedProfiles?: number;
  error?: string;
}

export interface RunSummary {
  sources: SourceSummary[];
  error?: string;
}

interface Options {
  trigger: string;
  dataDir: string;
  connectors: Connector[];
  now?: () => Date;
  sleep?: (ms: number) => Promise<unknown>;
  fetchText?: ConnectorContext['fetchText'];
  // Without it the approved jobs are not scored.
  match?: MatchSettings;
}

const message = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

const addError = (target: { error?: string }, error: string) => {
  target.error = target.error ? `${target.error}; ${error}` : error;
};

/** Collects every active search profile and records the execution as a run. */
export async function runCollection(
  db: DatabaseSync,
  {
    trigger,
    dataDir,
    connectors,
    now = () => new Date(),
    sleep = (ms) => setTimeout(ms),
    fetchText,
    match,
  }: Options,
): Promise<{ runId: number; summary: RunSummary }> {
  const startedAt = now().toISOString();
  const runId = Number(
    db
      .prepare('INSERT INTO run ("trigger", started_at) VALUES (?, ?)')
      .run(trigger, startedAt).lastInsertRowid,
  );
  const summary: RunSummary = { sources: [] };
  // Sources that blocked us: no further calls in this run, even if the
  // cooldown stored in `source.blocked_until` expires before it ends.
  const blocked = new Set<string>();
  // `collect` calls of this run by source, for `runLimit`.
  const runCalls = new Map<string, number>();
  const retryable = (error: unknown) =>
    !(error instanceof RateLimitError) && !(error instanceof SourceLimitError);

  // Approved jobs of this run, scored once every source was collected.
  const approved: {
    id: number;
    found: JobCandidate;
    connector: Connector;
    ctx: ConnectorContext;
    entry: SourceSummary;
  }[] = [];

  // The job ids each source returned.
  const bySource = new Map<string, Set<number>>();

  function markBlocked(sourceId: string, { retryAfter }: RateLimitError) {
    blocked.add(sourceId);
    const count = Number(
      db.prepare('SELECT block_count FROM source WHERE id = ?').get(sourceId)
        ?.block_count,
    );
    // Capped at a year: a huge header would overflow the Date.
    const seconds = Math.min(
      retryAfter ?? BLOCK_SECONDS[Math.min(count, BLOCK_SECONDS.length - 1)]!,
      365 * 24 * 60 * 60,
    );
    db.prepare(
      `UPDATE source SET blocked_until = ?, block_count = block_count + 1
        WHERE id = ?`,
    ).run(new Date(now().getTime() + seconds * 1000).toISOString(), sourceId);
  }

  // Enforces the source policy, then records the call about to be made.
  // Only `collect` counts; `describe` calls are not limited.
  function reserveCall({ id, policy }: Connector) {
    const at = now();
    const iso = at.toISOString();
    const day = iso.slice(0, 10);
    const { last, calls } = db
      .prepare(
        `SELECT MAX(at) AS last, COUNT(*) FILTER (WHERE day = ?) AS calls
          FROM source_call WHERE source_id = ?`,
      )
      .get(day, id) as { last: string | null; calls: number };
    if (calls >= policy.dailyLimit) throw new SourceLimitError('daily-limit');
    if (
      last !== null &&
      at.getTime() - Date.parse(last) < policy.minIntervalSeconds * 1000
    ) {
      throw new SourceLimitError('min-interval');
    }
    db.prepare(
      'INSERT INTO source_call (source_id, day, at) VALUES (?, ?, ?)',
    ).run(id, day, iso);
  }

  async function waitTurn({ id, policy }: Connector) {
    const last = db
      .prepare('SELECT MAX(at) AS last FROM source_call WHERE source_id = ?')
      .get(id)?.last;
    if (typeof last !== 'string') return;
    const interval = policy.minIntervalSeconds * 1000;
    const left = Date.parse(last) + interval - now().getTime();
    // Capped against clock jumps; the margin covers a timer firing early.
    if (left > 0) await sleep(Math.min(left, interval) + 100);
  }

  // Start of the last recorded run that searched each profile with success.
  function lastSearched(sourceId: string) {
    const rows = db
      .prepare(
        `SELECT e.value ->> 'profile_id' AS id, MAX(run.started_at) AS at
          FROM run, json_each(run.summary_json, '$.sources') AS e
          WHERE e.value ->> 'source_id' = ? AND e.value ->> 'status' = 'ok'
            AND e.value ->> 'skipped' IS NULL
          GROUP BY 1`,
      )
      .all(sourceId);
    return new Map(rows.map((r) => [Number(r.id), String(r.at)]));
  }

  // Stalest first; never collected profiles lead, in id order.
  function stalestFirst(profiles: SearchProfile[], sourceId: string) {
    const at = lastSearched(sourceId);
    return [...profiles].sort((a, b) =>
      (at.get(a.id) ?? '').localeCompare(at.get(b.id) ?? ''),
    );
  }

  // A rotation goes from one count of missing jobs to the next: it ends once
  // every profile of the source was searched, however many runs that takes.
  function reconcile(
    sourceId: string,
    seen: Set<number>,
    profiles: SearchProfile[],
  ) {
    const since = String(
      db
        .prepare(
          `UPDATE source
            SET rotation_started_at = COALESCE(rotation_started_at, ?)
            WHERE id = ? RETURNING rotation_started_at AS at`,
        )
        .get(startedAt, sourceId)?.at,
    );
    // This run is not recorded yet.
    const searched = lastSearched(sourceId);
    for (const entry of summary.sources) {
      if (
        entry.source_id === sourceId &&
        entry.status === 'ok' &&
        !entry.skipped
      ) {
        searched.set(entry.profile_id, startedAt);
      }
    }
    const complete = profiles
      .filter((profile) => profile.source_ids.includes(sourceId))
      .every((profile) => (searched.get(profile.id) ?? '') >= since);
    reconcileSource(db, { sourceId, seen, complete, since, now });
    if (complete) {
      db.prepare(
        'UPDATE source SET rotation_started_at = NULL WHERE id = ?',
      ).run(sourceId);
    }
  }

  async function collectSource(
    profile: SearchProfile,
    connector: Connector,
    discardReason: ReturnType<typeof prefilter>,
    entry: SourceSummary,
    seen: Set<number>,
  ) {
    // `enabled` of an existing row belongs to the scheduler.
    db.prepare(
      `INSERT INTO source (id, kind, enabled, min_interval_seconds)
        VALUES (?, 'connector', 1, ?)
        ON CONFLICT (id) DO UPDATE SET kind = excluded.kind,
          min_interval_seconds = excluded.min_interval_seconds`,
    ).run(connector.id, connector.policy.minIntervalSeconds);

    const until = db
      .prepare('SELECT blocked_until FROM source WHERE id = ?')
      .get(connector.id)?.blocked_until;
    if (
      blocked.has(connector.id) ||
      (typeof until === 'string' && Date.parse(until) > now().getTime())
    ) {
      throw new SourceLimitError('blocked');
    }
    const ctx: ConnectorContext = fetchText
      ? { fetchText }
      : createHttpContext({
          sourceId: connector.id,
          userAgent: connector.userAgent,
        });

    let failure: unknown;
    let candidates;
    try {
      candidates = await withRetry(
        async () => {
          // Before waiting: a spent budget must not cost an interval.
          const calls = runCalls.get(connector.id) ?? 0;
          if (calls >= (connector.runLimit ?? Infinity)) {
            throw new SourceLimitError('run-limit');
          }
          if (connector.queue) await waitTurn(connector);
          reserveCall(connector);
          runCalls.set(connector.id, calls + 1);
          entry.attempts++;
          try {
            return await connector.collect(profile, ctx);
          } catch (error) {
            failure = error;
            throw error;
          }
        },
        {
          // A retry is a call too: it waits out the source's interval.
          sleep: (ms) =>
            sleep(Math.max(ms, connector.policy.minIntervalSeconds * 1000)),
          retryable,
        },
      );
    } catch (error) {
      if (error instanceof RateLimitError) markBlocked(connector.id, error);
      // A limit hit on a retry must not hide why the source was failing.
      if (error instanceof SourceLimitError && failure) {
        entry.skipped = error.reason;
        throw failure;
      }
      throw error;
    }
    db.prepare('UPDATE source SET block_count = 0 WHERE id = ?').run(
      connector.id,
    );
    entry.found = candidates.length;

    for (const candidate of candidates) {
      const parsed = JobCandidateSchema.safeParse(candidate);
      if (!parsed.success) {
        const fields = parsed.error.issues.map((i) => i.path.join('.'));
        addError(entry, `invalid candidate: ${fields.join(', ')}`);
        continue;
      }
      const found = parsed.data;
      const job = {
        url: found.apply_url,
        title: found.title,
        company: found.company,
        location: found.location,
        sourceId: connector.id,
      };
      // A known job only moves last_seen: no pre-filter, no describe.
      if (findJobId(db, job) !== null) {
        seen.add(upsertJob(db, job, now().toISOString()).id);
        entry.duplicates++;
        continue;
      }

      const reason = discardReason(job);
      let { description } = found;
      if (
        !reason &&
        description === null &&
        connector.describe &&
        !blocked.has(connector.id)
      ) {
        try {
          description = await withRetry(() => connector.describe!(found, ctx), {
            sleep,
            retryable,
          });
        } catch (error) {
          if (error instanceof RateLimitError) {
            markBlocked(connector.id, error);
          }
          addError(entry, `describe ${job.url}: ${message(error)}`);
        }
      }

      const { id, created } = upsertJob(db, job, now().toISOString(), {
        runId,
        searchProfileId: profile.id,
        description,
        lang: detectLang(`${job.title} ${description ?? ''}`),
      });
      seen.add(id);
      if (!created) {
        entry.duplicates++;
        continue;
      }
      entry.new++;
      if (reason) {
        recordDiscard(db, id, reason);
        entry.discarded++;
      } else {
        entry.approved++;
        approved.push({ id, found, connector, ctx, entry });
      }
    }
  }

  async function matchApproved(settings: MatchSettings) {
    for (const { id, found, connector, ctx, entry } of approved) {
      const describe = async () => {
        if (!connector.describe || blocked.has(connector.id)) return null;
        try {
          return await connector.describe(found, ctx);
        } catch (error) {
          if (error instanceof RateLimitError) {
            markBlocked(connector.id, error);
          }
          throw error;
        }
      };
      try {
        const outcome = await matchJob(db, id, {
          ...settings,
          dataDir,
          describe,
          now,
        });
        if (outcome.status !== 'skipped') {
          entry.matched = (entry.matched ?? 0) + 1;
        }
      } catch (error) {
        addError(entry, `match ${found.apply_url}: ${message(error)}`);
      }
    }
  }

  try {
    const { data } = await loadPersona(join(dataDir, 'persona'));
    const preferences: Preferences = data.preferences;
    const discardReason = prefilter(preferences);

    const profiles = listActiveSearchProfiles(db);
    for (const connector of connectors) {
      const ordered = connector.queue
        ? stalestFirst(profiles, connector.id)
        : profiles;
      // Stands for every profile left once the source is done for this run.
      let lastEntry: SourceSummary | undefined;
      for (const profile of ordered) {
        if (!profile.source_ids.includes(connector.id)) continue;
        if (lastEntry) {
          lastEntry.skippedProfiles! += 1;
          continue;
        }
        const entry: SourceSummary = {
          profile_id: profile.id,
          source_id: connector.id,
          status: 'ok',
          attempts: 0,
          found: 0,
          new: 0,
          duplicates: 0,
          discarded: 0,
          approved: 0,
        };
        summary.sources.push(entry);
        const seen = bySource.get(connector.id) ?? new Set<number>();
        bySource.set(connector.id, seen);
        try {
          await collectSource(profile, connector, discardReason, entry, seen);
        } catch (error) {
          if (error instanceof SourceLimitError) {
            entry.skipped = error.reason;
            if (error.reason === 'blocked' || error.reason === 'run-limit') {
              entry.skippedProfiles = 1;
              lastEntry = entry;
            }
          } else {
            entry.status = 'failed';
            addError(entry, message(error));
          }
        }
      }
    }
    for (const [sourceId, seen] of bySource) {
      reconcile(sourceId, seen, profiles);
    }
    if (match) await matchApproved(match);
  } catch (error) {
    summary.error = message(error);
  } finally {
    db.prepare(
      'UPDATE run SET finished_at = ?, summary_json = ? WHERE id = ?',
    ).run(now().toISOString(), JSON.stringify(summary), runId);
  }
  return { runId, summary };
}

import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import {
  JobCandidateSchema,
  type Connector,
  type ConnectorContext,
} from '../connectors/types.js';
import { findJobId, upsertJob } from '../jobs/dedup.js';
import { loadPersona } from '../persona/load.js';
import type { Preferences } from '../persona/schema.js';
import { prefilter, recordDiscard } from '../prefilter/prefilter.js';
import {
  listActiveSearchProfiles,
  type SearchProfile,
} from '../search-profiles/store.js';
import { detectLang } from './lang.js';
import { withRetry } from './retry.js';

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
}

const fetchWithTimeout = async (url: string) => {
  const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
  if (!res.ok) {
    await res.body?.cancel();
    throw new Error(`HTTP ${res.status}`);
  }
  return res.text();
};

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
    sleep,
    fetchText = fetchWithTimeout,
  }: Options,
): Promise<{ runId: number; summary: RunSummary }> {
  const runId = Number(
    db
      .prepare('INSERT INTO run ("trigger", started_at) VALUES (?, ?)')
      .run(trigger, now().toISOString()).lastInsertRowid,
  );
  const summary: RunSummary = { sources: [] };
  const ctx: ConnectorContext = { fetchText };

  // ponytail: policy.dailyLimit and minIntervalSeconds are not enforced across
  // runs, the scheduler or the connector owns that.
  async function collectSource(
    profile: SearchProfile,
    connector: Connector,
    discardReason: ReturnType<typeof prefilter>,
    entry: SourceSummary,
  ) {
    db.prepare(
      `INSERT INTO source (id, kind, enabled, min_interval_seconds)
        VALUES (?, 'connector', 1, ?)
        ON CONFLICT (id) DO UPDATE SET kind = excluded.kind,
          enabled = 1, min_interval_seconds = excluded.min_interval_seconds`,
    ).run(connector.id, connector.policy.minIntervalSeconds);

    const candidates = await withRetry(
      () => {
        entry.attempts++;
        return connector.collect(profile, ctx);
      },
      { sleep },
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
        upsertJob(db, job, now().toISOString());
        entry.duplicates++;
        continue;
      }

      const reason = discardReason(job);
      let { description } = found;
      if (!reason && description === null && connector.describe) {
        try {
          description = await withRetry(() => connector.describe!(found, ctx), {
            sleep,
          });
        } catch (error) {
          addError(entry, `describe ${job.url}: ${message(error)}`);
        }
      }

      const { id, created } = upsertJob(db, job, now().toISOString(), {
        runId,
        searchProfileId: profile.id,
        description,
        lang: detectLang(`${job.title} ${description ?? ''}`),
      });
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
      }
    }
  }

  try {
    const { data } = await loadPersona(join(dataDir, 'persona'));
    const preferences: Preferences = data.preferences;
    const discardReason = prefilter(preferences);

    for (const profile of listActiveSearchProfiles(db)) {
      for (const connector of connectors) {
        if (!profile.source_ids.includes(connector.id)) continue;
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
        try {
          await collectSource(profile, connector, discardReason, entry);
        } catch (error) {
          entry.status = 'failed';
          addError(entry, message(error));
        }
      }
    }
  } catch (error) {
    summary.error = message(error);
  } finally {
    db.prepare(
      'UPDATE run SET finished_at = ?, summary_json = ? WHERE id = ?',
    ).run(now().toISOString(), JSON.stringify(summary), runId);
  }
  return { runId, summary };
}

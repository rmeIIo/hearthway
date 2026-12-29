import type { DatabaseSync } from 'node:sqlite';
import { runCollection } from '../collection/pipeline.js';
import type { Connector } from '../connectors/types.js';
import type { MatchSettings } from '../match/engine.js';
import { selectDigest, sendDigest } from '../notify/digest.js';
import type { Logger } from '../server/logger.js';
import { scheduleMatches, type CronSchedule } from './cron.js';

/** Runs the collection on the scheduled minutes, or on demand. */
export function startScheduler({
  db,
  dataDir,
  connectors,
  sources,
  schedules,
  logger,
  now = () => new Date(),
  tickMs = 30_000,
  match,
  digest,
}: {
  db: DatabaseSync;
  dataDir: string;
  connectors: Connector[];
  sources: Record<string, boolean>;
  schedules: CronSchedule[];
  logger: Logger;
  now?: () => Date;
  tickMs?: number;
  match?: MatchSettings;
  digest?: { threshold: number; webhookUrl: string; ntfyUrl: string };
}): { stop(): void; runNow(): boolean } {
  const enabled = (id: string) => sources[id] === true;
  const sync = db.prepare(
    `INSERT INTO source (id, kind, enabled, min_interval_seconds)
      VALUES (?, 'connector', ?, ?)
      ON CONFLICT (id) DO UPDATE SET enabled = excluded.enabled,
        kind = excluded.kind,
        min_interval_seconds = excluded.min_interval_seconds`,
  );
  for (const { id, policy } of connectors) {
    sync.run(id, enabled(id) ? 1 : 0, policy.minIntervalSeconds);
  }
  const active = connectors.filter(({ id }) => enabled(id));

  async function notify(runId: number) {
    if (!digest?.webhookUrl && !digest?.ntfyUrl) return;
    try {
      const jobs = selectDigest(db, runId, digest.threshold);
      await sendDigest(jobs, digest, { logger });
    } catch (error) {
      logger.error('digest.failed', { error: String(error) });
    }
  }

  let running = false;
  // ponytail: in memory and without catch-up; a restart within the same minute
  // may run it again.
  let lastMinute: number | undefined;

  /** Starts a run in the background; false when one is already going. */
  function collect(trigger: 'cron' | 'manual'): boolean {
    if (running) return false;
    running = true;
    void (async () => {
      try {
        const { runId, summary } = await runCollection(db, {
          trigger,
          dataDir,
          connectors: active,
          now,
          match,
        });
        logger.info('collection.finished', {
          error: summary.error,
          sources: summary.sources.map((source) => ({
            source_id: source.source_id,
            status: source.status,
            found: source.found,
            new: source.new,
            skipped: source.skipped,
          })),
        });
        await notify(runId);
      } catch (error) {
        logger.error('collection.failed', { error: String(error) });
      } finally {
        running = false;
      }
    })();
    return true;
  }

  function tick() {
    const date = now();
    const minute = Math.floor(date.getTime() / 60_000);
    if (running || minute === lastMinute) return;
    if (!scheduleMatches(schedules, date)) return;
    lastMinute = minute;
    collect('cron');
  }

  const timer = setInterval(tick, tickMs).unref();
  return {
    stop: () => clearInterval(timer),
    runNow: () => collect('manual'),
  };
}

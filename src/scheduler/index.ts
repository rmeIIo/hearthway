import type { DatabaseSync } from 'node:sqlite';
import { runCollection } from '../collection/pipeline.js';
import type { Connector } from '../connectors/types.js';
import type { MatchSettings } from '../match/engine.js';
import type { Logger } from '../server/logger.js';
import { scheduleMatches, type CronSchedule } from './cron.js';

/** Runs the collection on the minutes matched by the schedules. */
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
}): { stop(): void } {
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

  let running = false;
  // ponytail: in memory and without catch-up; a restart within the same minute
  // may run it again.
  let lastMinute: number | undefined;

  async function tick() {
    const date = now();
    const minute = Math.floor(date.getTime() / 60_000);
    if (running || minute === lastMinute) return;
    if (!scheduleMatches(schedules, date)) return;
    lastMinute = minute;
    running = true;
    try {
      const { summary } = await runCollection(db, {
        trigger: 'cron',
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
    } catch (error) {
      logger.error('collection.failed', { error: String(error) });
    } finally {
      running = false;
    }
  }

  const timer = setInterval(() => void tick(), tickMs).unref();
  return { stop: () => clearInterval(timer) };
}

import type { IncomingMessage, ServerResponse } from 'node:http';
import type { DatabaseSync } from 'node:sqlite';
import type { RunSummary } from '../collection/pipeline.js';
import { reject, send } from './search-profile-routes.js';

interface Row {
  id: number;
  trigger: string;
  started_at: string;
  finished_at: string | null;
  summary_json: string | null;
}

function start(
  req: IncomingMessage,
  res: ServerResponse,
  runNow?: () => boolean,
) {
  // The body is unused; drain it so the connection can be reused.
  req.resume();
  // A cross-site page can POST without a preflight (CSRF), but not send
  // application/json.
  const type = req.headers['content-type']?.split(';')[0]?.trim();
  if (type?.toLowerCase() !== 'application/json') {
    send(res, 415, { error: 'unsupported_media_type' });
  } else if (!runNow) {
    send(res, 503, { error: 'no_scheduler' });
  } else if (runNow()) {
    send(res, 202, { started: true });
  } else {
    send(res, 409, { error: 'already_running' });
  }
}

/** Returns false when the request is not GET or POST /api/runs. */
export function handleRuns(
  db: DatabaseSync,
  req: IncomingMessage,
  res: ServerResponse,
  runNow?: () => boolean,
): boolean {
  const [path, ...query] = (req.url ?? '').split('?');
  if (path !== '/api/runs') return false;
  if (req.method === 'POST') {
    start(req, res, runNow);
    return true;
  }
  if (req.method !== 'GET') return false;
  const value = new URLSearchParams(query.join('?')).get('limit') ?? '50';
  const limit = Number(value);
  if (!/^\d+$/.test(value) || limit < 1 || limit > 200) {
    const message = 'limit: must be an integer from 1 to 200';
    reject(res, [{ field: 'limit', message }]);
    return true;
  }

  // ponytail: last 50 runs aggregated in JS; move to SQL or a cursor when
  // history grows.
  const rows = db
    .prepare(
      `SELECT id, "trigger", started_at, finished_at, summary_json
        FROM run ORDER BY id DESC LIMIT ?`,
    )
    .all(limit) as unknown as Row[];

  const totals = new Map<
    string,
    { source_id: string; runs: number; failed: number; skipped: number }
  >();
  const runs = rows.map(({ summary_json, ...run }) => {
    const { sources, error = null } = JSON.parse(
      summary_json ?? '{"sources":[]}',
    ) as RunSummary;
    // A source has one entry per profile: count each run once.
    for (const id of new Set(sources.map((s) => s.source_id))) {
      const entries = sources.filter((s) => s.source_id === id);
      const total = totals.get(id) ?? {
        source_id: id,
        runs: 0,
        failed: 0,
        skipped: 0,
      };
      total.runs++;
      if (entries.some((s) => s.status === 'failed')) total.failed++;
      // A limit hit on a retry leaves `skipped` on a failed entry.
      if (entries.some((s) => s.skipped && s.status !== 'failed')) {
        total.skipped++;
      }
      totals.set(id, total);
    }
    // Only this process collects, so an unfinished run older than it is dead.
    const interrupted =
      run.finished_at === null &&
      Date.parse(run.started_at ?? '') < performance.timeOrigin;
    return { ...run, ...(interrupted && { interrupted }), error, sources };
  });
  const bySource = [...totals.values()].sort((a, b) =>
    a.source_id.localeCompare(b.source_id),
  );
  send(res, 200, { runs, by_source: bySource });
  return true;
}

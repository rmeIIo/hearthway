import type { IncomingMessage, ServerResponse } from 'node:http';
import type { DatabaseSync } from 'node:sqlite';
import { STAGES } from '../funnel/stages.js';
import { reject, send } from './search-profile-routes.js';

/** Returns false when the request is not GET /api/jobs. */
export function handleJobs(
  db: DatabaseSync,
  threshold: number,
  req: IncomingMessage,
  res: ServerResponse,
): boolean {
  const [path, ...query] = (req.url ?? '').split('?');
  if (path !== '/api/jobs' || req.method !== 'GET') return false;
  const params = new URLSearchParams(query.join('?'));
  const stage = params.get('stage');
  const source = params.get('source');
  const sources = db
    .prepare('SELECT id, kind, enabled FROM source ORDER BY id')
    .all();

  const fields: { field: string; message: string }[] = [];
  const check = (field: string, value: string | null, allowed: unknown[]) => {
    if (value === null || allowed.includes(value)) return;
    const message = `${field}: must be one of ${allowed.join(', ')}`;
    fields.push({ field, message });
  };
  check('stage', stage, [...STAGES]);
  check(
    'source',
    source,
    sources.map((s) => s.id),
  );
  if (fields.length) {
    reject(res, fields);
    return true;
  }

  // SQLite sorts NULL below every number, so DESC already puts it last.
  const jobs = db
    .prepare(
      `SELECT job.id, title, company, location, status AS stage, source_id,
          m.score, discard_reason, first_seen
        FROM job
        LEFT JOIN (
          SELECT job_id, score, MAX(id) FROM job_match
          WHERE stale = 0 GROUP BY job_id
        ) AS m ON m.job_id = job.id
        WHERE (? IS NULL OR status = ?) AND (? IS NULL OR source_id = ?)
        ORDER BY m.score DESC, first_seen DESC, job.id DESC`,
    )
    .all(stage, stage, source, source);
  send(res, 200, { stages: STAGES, sources, threshold, jobs });
  return true;
}

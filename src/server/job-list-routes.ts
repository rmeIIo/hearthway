import type { IncomingMessage, ServerResponse } from 'node:http';
import type { DatabaseSync } from 'node:sqlite';
import { STAGES } from '../funnel/stages.js';
import { reject, send } from './search-profile-routes.js';

/** Any single segment, so a malformed id also gets the JSON 404. */
export const JOB_PATH = /^\/api\/jobs\/([^/]+)$/;

function sendJob(
  db: DatabaseSync,
  threshold: number,
  id: string,
  res: ServerResponse,
) {
  const job = /^\d+$/.test(id)
    ? db
        .prepare(
          `SELECT id, title, company, location, status AS stage, source_id,
            description, apply_url, discard_reason, first_seen
            FROM job WHERE id = ?`,
        )
        .get(Number(id))
    : undefined;
  if (!job) {
    send(res, 404, { error: 'not_found' });
    return;
  }
  const row = db
    .prepare(
      `SELECT score, breakdown_json, gaps_json, model, created_at
        FROM job_match WHERE job_id = ? AND stale = 0
        ORDER BY id DESC LIMIT 1`,
    )
    .get(Number(id));
  const match = row
    ? {
        score: row.score,
        breakdown: JSON.parse(String(row.breakdown_json)),
        gaps: JSON.parse(String(row.gaps_json)),
        model: row.model,
        created_at: row.created_at,
      }
    : null;
  send(res, 200, { threshold, job, match });
}

/** Returns false when the request is not GET /api/jobs or /api/jobs/:id. */
export function handleJobs(
  db: DatabaseSync,
  threshold: number,
  req: IncomingMessage,
  res: ServerResponse,
): boolean {
  const [path = '', ...query] = (req.url ?? '').split('?');
  if (req.method !== 'GET') return false;
  const id = JOB_PATH.exec(path)?.[1];
  if (id !== undefined) {
    sendJob(db, threshold, id, res);
    return true;
  }
  if (path !== '/api/jobs') return false;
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
        WHERE ((? IS NULL AND status <> 'possibly_closed') OR status = ?)
          AND (? IS NULL OR source_id = ?)
        ORDER BY m.score DESC, first_seen DESC, job.id DESC`,
    )
    .all(stage, stage, source, source);
  send(res, 200, { stages: STAGES, sources, threshold, jobs });
  return true;
}

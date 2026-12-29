import type { IncomingMessage, ServerResponse } from 'node:http';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import * as z from 'zod';
import { validateDraft } from '../../rules/index.js';
import type { ResumeDraft } from '../../rules/types.js';
import type { MatchSettings } from '../match/engine.js';
import { loadPersona } from '../persona/load.js';
import { runResumeCycle } from '../resume/cycle.js';
import { reviseResume } from '../resume/revise.js';
import { readJson, reject, send } from './search-profile-routes.js';

/** Any single segment, so a malformed id also gets the JSON 404. */
export const RESUME_ROUTES_PATH =
  /^\/api\/(?:jobs\/([^/]+)\/resume|resumes\/([^/]+))$/;

const EditSchema = z.object({
  texts: z.record(z.string(), z.string()),
  acceptStyleWarnings: z.boolean().optional(),
});

// 0 matches no row.
const toId = (segment: string) => (/^\d+$/.test(segment) ? Number(segment) : 0);

async function latest(
  db: DatabaseSync,
  dataDir: string,
  jobId: number,
  res: ServerResponse,
) {
  const row = db
    .prepare(
      `SELECT id, content_json, state, style_accepted FROM resume
        WHERE job_id = ? ORDER BY id DESC LIMIT 1`,
    )
    .get(jobId);
  if (!row) {
    send(res, 404, { error: 'not_found' });
    return;
  }
  const content = JSON.parse(String(row.content_json)) as ResumeDraft;
  const { data } = await loadPersona(join(dataDir, 'persona'));
  send(res, 200, {
    id: row.id,
    state: row.state,
    style_accepted: Boolean(row.style_accepted),
    content,
    issues: validateDraft(content, data).issues,
  });
}

async function generate(
  db: DatabaseSync,
  dataDir: string,
  match: MatchSettings | undefined,
  jobId: number,
  res: ServerResponse,
) {
  if (!match?.llm) {
    send(res, 503, { error: 'no_provider' });
    return;
  }
  const outcome = await runResumeCycle(db, jobId, {
    dataDir,
    llm: match.llm,
    model: match.model,
  });
  if (outcome.status === 'skipped') {
    send(res, 409, { error: 'skipped', reason: outcome.reason });
  } else {
    send(res, 200, outcome);
  }
}

async function revise(
  db: DatabaseSync,
  dataDir: string,
  id: number,
  req: IncomingMessage,
  res: ServerResponse,
) {
  const body = await readJson(req, res);
  if (!body) return;
  const edit = EditSchema.safeParse(body.json);
  const outcome = edit.success
    ? await reviseResume(db, id, edit.data, { dataDir })
    : ({ status: 'invalid' } as const);
  if ('issues' in outcome) {
    send(res, 200, {
      state: outcome.status === 'ready' ? 'ready for review' : 'blocked',
      issues: outcome.issues,
    });
  } else if (outcome.status === 'not-found') {
    send(res, 404, { error: 'not_found' });
  } else {
    reject(res, [{ field: 'texts', message: 'texts: invalid' }]);
  }
}

/**
 * Returns false when the request is not GET or POST /api/jobs/:id/resume, or
 * PUT /api/resumes/:id.
 */
export async function handleResumes(
  db: DatabaseSync,
  dataDir: string,
  match: MatchSettings | undefined,
  req: IncomingMessage,
  res: ServerResponse,
): Promise<boolean> {
  const found = RESUME_ROUTES_PATH.exec(req.url?.split('?')[0] ?? '');
  if (!found) return false;
  const [, jobId, resumeId] = found;

  if (jobId !== undefined && req.method === 'GET') {
    await latest(db, dataDir, toId(jobId), res);
  } else if (jobId !== undefined && req.method === 'POST') {
    // A cross-site page can POST without a preflight. Browsers then send Origin
    // and cannot send JSON.
    if (
      req.headers.origin !== undefined &&
      req.headers['content-type']?.split(';')[0]?.trim() !== 'application/json'
    ) {
      send(res, 415, { error: 'unsupported_media_type' });
    } else {
      await generate(db, dataDir, match, toId(jobId), res);
    }
  } else if (resumeId !== undefined && req.method === 'PUT') {
    await revise(db, dataDir, toId(resumeId), req, res);
  } else {
    return false;
  }
  return true;
}

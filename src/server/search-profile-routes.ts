import type { IncomingMessage, ServerResponse } from 'node:http';
import type { DatabaseSync } from 'node:sqlite';
import {
  createSearchProfile,
  listSearchProfiles,
  updateSearchProfile,
  validateSearchProfile,
  type FieldError,
} from '../search-profiles/store.js';

const ROUTE = /^\/api\/search-profiles(?:\/(\d+))?$/;
const MAX_BODY_BYTES = 16 * 1024;

export const send = (res: ServerResponse, status: number, body: unknown) => {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
};

export const reject = (
  res: ServerResponse,
  fields: FieldError[],
  status = 400,
) => send(res, status, { error: 'validation', fields });

const bodyError = (message: string) => [
  { field: 'body', message: `body: ${message}` },
];

// Answers the request itself and returns undefined when the body is unusable.
export async function readJson(
  req: IncomingMessage,
  res: ServerResponse,
  maxBytes = MAX_BODY_BYTES,
): Promise<{ json: unknown } | undefined> {
  // A cross-site page can send text/plain without a preflight (CSRF), but not
  // application/json.
  const type = req.headers['content-type']?.split(';')[0]?.trim();
  if (type?.toLowerCase() !== 'application/json') {
    send(res, 415, { error: 'unsupported_media_type' });
    return;
  }
  const chunks: Buffer[] = [];
  let size = 0;
  // Keep draining past the limit so the client still receives the response.
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size <= maxBytes) chunks.push(chunk);
  }
  if (size > maxBytes) {
    reject(res, bodyError(`larger than ${maxBytes / 1024} KiB`), 413);
    return;
  }
  try {
    return { json: JSON.parse(Buffer.concat(chunks).toString('utf8')) };
  } catch {
    reject(res, bodyError('invalid JSON'));
  }
}

/** Returns false when the request is not one of these routes. */
export async function handleSearchProfiles(
  db: DatabaseSync,
  req: IncomingMessage,
  res: ServerResponse,
): Promise<boolean> {
  const match = ROUTE.exec(req.url?.split('?')[0] ?? '');
  if (!match) return false;
  const id = match[1] === undefined ? undefined : Number(match[1]);

  if (id === undefined && req.method === 'GET') {
    send(res, 200, listSearchProfiles(db));
  } else if (id === undefined && req.method === 'POST') {
    const body = await readJson(req, res);
    if (!body) return true;
    const input = validateSearchProfile(body.json, { partial: false });
    if (input.ok) send(res, 201, createSearchProfile(db, input.value));
    else reject(res, input.fields);
  } else if (id !== undefined && req.method === 'PATCH') {
    const body = await readJson(req, res);
    if (!body) return true;
    const patch = validateSearchProfile(body.json, { partial: true });
    if (!patch.ok) {
      reject(res, patch.fields);
      return true;
    }
    const updated = updateSearchProfile(db, id, patch.value);
    if (updated) send(res, 200, updated);
    else send(res, 404, { error: 'not_found' });
  } else {
    return false;
  }
  return true;
}

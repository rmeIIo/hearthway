import { open } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { DatabaseSync } from 'node:sqlite';
import { pipeline } from 'node:stream/promises';
import { assembleResume, pdfPath } from '../resume/assemble.js';
import type { PdfRenderer } from '../resume/pdf.js';
import { send } from './search-profile-routes.js';

/** Any single segment, so a malformed id also gets the JSON 404. */
export const RESUME_PDF_PATH = /^\/api\/resumes\/([^/]+)\/pdf$/;

const FAILURES = {
  'not-found': [404, 'not_found'],
  'not-ready': [409, 'not_ready_for_review'],
  'no-renderer': [503, 'pdf_not_configured'],
} as const;

async function download(
  db: DatabaseSync,
  dataDir: string,
  id: number,
  res: ServerResponse,
) {
  const row = db
    .prepare('SELECT pdf_path, state FROM resume WHERE id = ?')
    .get(id);
  // BR-17: an old file must not outlive the approval.
  if (row && row.state !== 'ready for review') {
    const [status, error] = FAILURES['not-ready'];
    send(res, status, { error });
    return;
  }
  // The path is rebuilt from the id: the stored one breaks if dataDir moves.
  const file = row?.pdf_path
    ? await open(pdfPath(dataDir, id)).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== 'ENOENT') throw error;
        return undefined;
      })
    : undefined;
  if (!file) {
    send(res, 404, { error: 'not_found' });
    return;
  }
  res.writeHead(200, {
    'content-type': 'application/pdf',
    'content-disposition': `inline; filename="resume-${id}.pdf"`,
  });
  // Closes the file, also when the client goes away.
  await pipeline(file.createReadStream(), res);
}

/** Returns false when the request is not GET or POST /api/resumes/:id/pdf. */
export async function handleResumePdf(
  db: DatabaseSync,
  dataDir: string,
  renderer: PdfRenderer | null,
  req: IncomingMessage,
  res: ServerResponse,
): Promise<boolean> {
  const segment = RESUME_PDF_PATH.exec(req.url?.split('?')[0] ?? '')?.[1];
  if (segment === undefined) return false;
  if (req.method !== 'GET' && req.method !== 'POST') return false;
  // A cross-site page can POST without a preflight. Browsers then send Origin
  // and cannot send JSON.
  if (
    req.method === 'POST' &&
    req.headers.origin !== undefined &&
    req.headers['content-type']?.split(';')[0]?.trim() !== 'application/json'
  ) {
    send(res, 415, { error: 'unsupported_media_type' });
    return true;
  }
  // 0 matches no row.
  const id = /^\d+$/.test(segment) ? Number(segment) : 0;
  if (req.method === 'GET') {
    await download(db, dataDir, id, res);
    return true;
  }
  const outcome = await assembleResume(db, id, { dataDir, renderer });
  if (outcome.status === 'rendered') {
    send(res, 200, { path: outcome.path });
  } else {
    const [status, error] = FAILURES[outcome.status];
    send(res, status, { error });
  }
  return true;
}

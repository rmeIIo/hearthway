import { randomUUID } from 'node:crypto';
import { mkdir, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type { ResumeDraft } from '../../rules/types.js';
import { loadPersona } from '../persona/load.js';
import type { PdfRenderer } from './pdf.js';
import { renderResumeHtml } from './template.js';

export const pdfPath = (dataDir: string, id: number) =>
  join(dataDir, 'resumes', `${id}.pdf`);

export type AssembleOutcome =
  | { status: 'rendered'; path: string }
  | { status: 'not-found' | 'not-ready' | 'no-renderer' };

/**
 * Renders a stored resume to PDF. Contact data is read from the persona only
 * here, after the LLM is done with the draft (BR-04). Documents and the address
 * are never printed (BR-15).
 */
export async function assembleResume(
  db: DatabaseSync,
  id: number,
  { dataDir, renderer }: { dataDir: string; renderer: PdfRenderer | null },
): Promise<AssembleOutcome> {
  const row = db
    .prepare('SELECT content_json, state FROM resume WHERE id = ?')
    .get(id) as { content_json: string; state: string } | undefined;
  if (!row) return { status: 'not-found' };
  // BR-17: only a resume that passed every mandatory rule gets a PDF.
  if (row.state !== 'ready for review') return { status: 'not-ready' };
  if (!renderer) return { status: 'no-renderer' };

  const { data } = await loadPersona(join(dataDir, 'persona'));
  const { identity, contact } = data.persona;
  const html = renderResumeHtml(JSON.parse(row.content_json) as ResumeDraft, {
    name: identity.name,
    email: contact.email ?? '',
    phone: contact.phone ?? '',
  });
  const pdf = await renderer.render(html);

  const path = pdfPath(dataDir, id);
  await mkdir(join(dataDir, 'resumes'), { recursive: true });
  // Renamed into place, so a download never reads half a file.
  const temp = `${path}.${randomUUID()}.tmp`;
  await writeFile(temp, pdf);
  await rename(temp, path);
  db.prepare('UPDATE resume SET pdf_path = ? WHERE id = ?').run(path, id);
  return { status: 'rendered', path };
}

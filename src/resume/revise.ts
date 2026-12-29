import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { validateDraft } from '../../rules/index.js';
import type { Issue, ResumeDraft } from '../../rules/types.js';
import { loadPersona } from '../persona/load.js';
import { pdfPath } from './assemble.js';
import { markReady } from './cycle.js';
import { saveValidation } from './generate.js';

export type ReviseOutcome =
  | { status: 'not-found' | 'invalid' }
  | { status: 'ready'; issues: Issue[]; moved: boolean }
  | { status: 'blocked'; issues: Issue[] };

/**
 * Replaces bullet texts of a stored resume and validates it again against the
 * current persona. Ids and claims stay, and no LLM is called. Fact issues always
 * block; style issues block until the person accepts them.
 */
// ponytail: no lock, one person uses the app, so concurrent edits overwrite
// each other. Add one if it becomes multi-user.
export async function reviseResume(
  db: DatabaseSync,
  resumeId: number,
  {
    texts,
    acceptStyleWarnings = false,
  }: { texts: Record<string, string>; acceptStyleWarnings?: boolean },
  { dataDir, now }: { dataDir: string; now?: () => Date },
): Promise<ReviseOutcome> {
  const row = db
    .prepare('SELECT job_id, content_json FROM resume WHERE id = ?')
    .get(resumeId) as { job_id: number; content_json: string } | undefined;
  if (!row) return { status: 'not-found' };
  const draft = JSON.parse(row.content_json) as ResumeDraft;

  const edits = new Map(Object.entries(texts));
  const ids = new Set(draft.bullets.map((bullet) => bullet.bulletId));
  for (const [id, text] of edits) {
    if (!ids.has(id) || !text.trim()) return { status: 'invalid' };
  }
  draft.bullets = draft.bullets.map((bullet) => ({
    ...bullet,
    text: edits.get(bullet.bulletId) ?? bullet.text,
  }));

  const { data } = await loadPersona(join(dataDir, 'persona'));
  const { issues, rulesVersion } = validateDraft(draft, data);
  const styleOnly =
    issues.length > 0 && issues.every((issue) => issue.kind === 'style');
  const accepted = styleOnly && acceptStyleWarnings;
  const approved = !issues.length || accepted;

  db.exec('BEGIN');
  try {
    db.prepare(
      `UPDATE resume SET content_json = ?, rules_version = ?,
        style_accepted = ?, state = ?, pdf_path = NULL WHERE id = ?`,
    ).run(
      JSON.stringify(draft),
      rulesVersion,
      accepted ? 1 : 0,
      approved ? 'ready for review' : 'blocked',
      resumeId,
    );
    saveValidation(db, resumeId, issues);
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  // The old PDF no longer matches the text.
  await rm(pdfPath(dataDir, resumeId), { force: true });

  if (!approved) return { status: 'blocked', issues };
  const moved = markReady(db, row.job_id, resumeId, now);
  return { status: 'ready', issues, moved };
}

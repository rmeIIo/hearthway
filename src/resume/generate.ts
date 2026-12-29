import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { RULES, validateDraft } from '../../rules/index.js';
import { SECTION_ORDER } from '../../rules/structure.js';
import type { Claim, Issue, ResumeDraft } from '../../rules/types.js';
import { LlmConsentError, type LlmClient } from '../llm/client.js';
import { loadPersona } from '../persona/load.js';
import { buildResumePrompt, RESUME_PROMPT_VERSION } from './prompt.js';
import { SelectionSchema, type Selection } from './schema.js';
import {
  candidateText,
  eligibleBullets,
  languageGap,
  rankCandidates,
  type Candidate,
  type Excluded,
} from './select.js';

// Not a page check: the structure rule owns page length.
const MAX_BULLETS = 8;

export type ResumeOutcome =
  | {
      status: 'generated';
      resumeId: number;
      warnings: string[];
      excluded: Excluded[];
      validation: ReturnType<typeof validateDraft>;
    }
  | {
      status: 'skipped';
      reason:
        | 'not-found'
        | 'no-description'
        | 'no-language'
        | 'no-eligible-bullets'
        | 'no-selection'
        | 'no-provider'
        | 'no-consent';
      warnings: string[];
      excluded?: Excluded[];
    };

export interface ResumeDeps {
  dataDir: string;
  llm: LlmClient | null;
  model: string;
  /** Issues of a rejected draft, sent back to the LLM on a retry. */
  feedback?: Issue[];
  now?: () => Date;
}

const claimsOf = (
  { bullet, experience, lang }: Candidate,
  skills: Set<string>,
): Claim[] => [
  { kind: 'role', value: experience.role[lang]! },
  ...bullet.tags
    .filter((tag) => skills.has(tag))
    .map((value): Claim => ({ kind: 'tech', value })),
];

/** Replaces the stored results of a resume with one row per rule. */
export function saveValidation(
  db: DatabaseSync,
  resumeId: number,
  issues: Issue[],
) {
  db.prepare('DELETE FROM validation_result WHERE resume_id = ?').run(resumeId);
  const insert = db.prepare(
    `INSERT INTO validation_result (resume_id, rule_id, passed, detail)
      VALUES (?, ?, ?, ?)`,
  );
  for (const { id } of RULES) {
    const messages = issues
      .filter((issue) => issue.rule === id)
      .map((issue) => issue.message);
    insert.run(
      resumeId,
      id,
      messages.length ? 0 : 1,
      messages.length ? JSON.stringify(messages) : null,
    );
  }
}

/**
 * Builds a draft resume for one job from confirmed persona bullets and stores
 * it. The LLM only picks ids: every text is copied from the persona (BR-02).
 * LLM errors other than missing consent reach the caller, and nothing is saved.
 */
export async function generateResume(
  db: DatabaseSync,
  jobId: number,
  { dataDir, llm, model, feedback, now = () => new Date() }: ResumeDeps,
): Promise<ResumeOutcome> {
  const job = db
    .prepare('SELECT title, description, lang FROM job WHERE id = ?')
    .get(jobId) as unknown as
    | {
        title: string;
        description: string | null;
        lang: 'pt' | 'en' | null;
      }
    | undefined;
  if (!job) return { status: 'skipped', reason: 'not-found', warnings: [] };
  const { title, description, lang } = job;
  if (!description?.trim()) {
    return { status: 'skipped', reason: 'no-description', warnings: [] };
  }
  const noLanguage = (warning: string): ResumeOutcome => ({
    status: 'skipped',
    reason: 'no-language',
    warnings: [warning],
  });
  if (!lang) return noLanguage('The job language is unknown');

  const { data, personaVersion } = await loadPersona(join(dataDir, 'persona'));
  const gap = languageGap(data, lang);
  if (gap) return noLanguage(gap);

  const { candidates, excluded } = eligibleBullets(data, lang);
  const skip = (
    reason: 'no-eligible-bullets' | 'no-selection' | 'no-consent',
  ): ResumeOutcome => ({
    status: 'skipped',
    reason,
    warnings: [],
    excluded,
  });
  if (!candidates.length) return skip('no-eligible-bullets');
  if (!llm) {
    return { status: 'skipped', reason: 'no-provider', warnings: [], excluded };
  }

  const ranked = rankCandidates(candidates, `${title} ${description}`);
  let selection: Selection;
  try {
    selection = await llm.complete({
      purpose: 'resume',
      ...buildResumePrompt({ title, description }, ranked, feedback),
      schema: SelectionSchema,
    });
  } catch (error) {
    if (!(error instanceof LlmConsentError)) throw error;
    return skip('no-consent');
  }

  const byId = new Map(ranked.map((c) => [c.bullet.id, c]));
  const ids = [...new Set(selection.bulletIds)].filter((id) => byId.has(id));
  const selected = ids.slice(0, MAX_BULLETS).map((id) => byId.get(id)!);
  if (!selected.length) return skip('no-selection');
  const warnings: string[] = [];
  const dropped = selection.bulletIds.length - ids.length;
  if (dropped) {
    warnings.push(`Unknown or duplicate ids dropped: ${dropped}`);
  }
  if (ids.length > MAX_BULLETS) {
    warnings.push(
      `Selected bullets left out by the limit of ${MAX_BULLETS}: ${ids.slice(MAX_BULLETS).join(', ')}`,
    );
  }

  const skills = new Set(data.skills.skills.map((skill) => skill.name));
  const sections = new Set(['header', 'experience']);
  if (skills.size) sections.add('skills');
  const draft: ResumeDraft = {
    language: lang,
    job: `${title}\n${description}`,
    sections: SECTION_ORDER.filter((name) => sections.has(name)),
    links: data.persona.links,
    bullets: selected.map((candidate) => ({
      bulletId: candidate.bullet.id,
      lang,
      text: candidateText(candidate.bullet, lang),
      claims: claimsOf(candidate, skills),
    })),
  };
  const validation = validateDraft(draft, data);

  const at = now().toISOString();
  let resumeId: number;
  db.exec('BEGIN');
  try {
    db.prepare(
      'INSERT OR IGNORE INTO persona_version (hash, loaded_at) VALUES (?, ?)',
    ).run(personaVersion, at);
    resumeId = Number(
      db
        .prepare(
          `INSERT INTO resume (job_id, persona_hash, lang, content_json, state,
            model, prompt_version, rules_version, created_at)
            VALUES (?, ?, ?, ?, 'draft', ?, ?, ?, ?)`,
        )
        .run(
          jobId,
          personaVersion,
          lang,
          JSON.stringify(draft),
          model,
          RESUME_PROMPT_VERSION,
          validation.rulesVersion,
          at,
        ).lastInsertRowid,
    );
    saveValidation(db, resumeId, validation.issues);
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  return { status: 'generated', resumeId, warnings, excluded, validation };
}

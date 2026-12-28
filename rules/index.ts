import type { PersonaData } from '../src/persona/index.js';
import { bullets } from './bullets.js';
import { facts } from './facts.js';
import { keywordGaps, keywords } from './keywords.js';
import { metrics } from './metrics.js';
import { sensitive } from './sensitive.js';
import { structure } from './structure.js';
import type { ResumeDraft, Rule } from './types.js';

/** Bump whenever a rule changes: it is stored with each resume (NFR-10). */
export const RULES_VERSION = '1.1.0';

// One file per rule, one entry here (NFR-19).
export const RULES: Rule[] = [
  facts,
  metrics,
  sensitive,
  bullets,
  structure,
  keywords,
];

// No options on purpose: a caller cannot skip a rule.
export function validateDraft(draft: ResumeDraft, persona: PersonaData) {
  const issues = RULES.flatMap((rule) => rule.check(draft, persona));
  return {
    ok: issues.length === 0,
    rulesVersion: RULES_VERSION,
    issues,
    keywordGaps: keywordGaps(draft, persona),
  };
}

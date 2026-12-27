import { afterEach, expect, test } from 'vitest';
import type { PersonaData } from '../src/persona/index.js';
import { RULES, RULES_VERSION, validateDraft } from './index.js';
import type { ResumeDraft } from './types.js';

const draft: ResumeDraft = { language: 'en', bullets: [] };
// Neither the empty draft nor the stub rule reads the persona.
const persona = { persona: { sensitive_fields: [] } } as unknown as PersonaData;
const registered = RULES.length;

afterEach(() => {
  RULES.length = registered;
});

test('a rule issue makes ok false and is returned', () => {
  const issue = { rule: 'stub', message: 'bullets.0.text is wrong' };
  RULES.push({ id: 'stub', check: () => [issue] });
  const result = validateDraft(draft, persona);
  expect(result.ok).toBe(false);
  expect(result.issues).toEqual([issue]);
});

test('no issues makes ok true and reports the version', () => {
  expect(validateDraft(draft, persona)).toEqual({
    ok: true,
    rulesVersion: RULES_VERSION,
    issues: [],
  });
});

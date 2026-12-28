import { afterEach, expect, test } from 'vitest';
import { loadPersona, type PersonaData } from '../src/persona/index.js';
import { RULES, RULES_VERSION, validateDraft } from './index.js';
import type { ResumeDraft } from './types.js';

const draft: ResumeDraft = {
  language: 'en',
  job: '',
  sections: [],
  links: [],
  bullets: [],
};
// Neither the empty draft nor the stub rule needs more than this.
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

// One draft per rule id that trips that rule and no other.
const trips: Record<string, string> = {
  facts: 'Cut by 45%.',
  metrics: 'Cut by ~40%.',
  sensitive: 'Write to ada@example.com.',
};

test('each rule, failing alone, makes ok false', async () => {
  const { data } = await loadPersona('test/fixtures/persona/valid');
  expect(Object.keys(trips)).toEqual(RULES.map((rule) => rule.id));
  for (const [id, text] of Object.entries(trips)) {
    const result = validateDraft(
      {
        language: 'en',
        job: '',
        sections: [],
        links: [],
        bullets: [{ bulletId: 'acme-api', lang: 'en', text, claims: [] }],
      },
      data,
    );
    expect(result.ok).toBe(false);
    expect(result.issues.map((issue) => issue.rule)).toEqual([id]);
  }
});

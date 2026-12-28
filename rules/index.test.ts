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
const persona = {
  persona: { sensitive_fields: [] },
  skills: { skills: [] },
  experiences: [],
} as unknown as PersonaData;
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
    keywordGaps: [],
  });
});

// A draft that passes every rule; each trip below changes one thing in it.
const passing = {
  text: 'Reduced latency by 40%.',
  job: 'TypeScript.',
  sections: ['header', 'experience'],
};
const trips: Record<string, Partial<typeof passing>> = {
  facts: { text: 'Reduced latency by 45%.' },
  metrics: { text: 'Reduced latency by ~40%.' },
  sensitive: { text: 'Emailed ada@example.com 40 times.' },
  bullet: { text: 'Reducing latency by 40%.' },
  structure: { sections: ['experience', 'header'] },
  keywords: { job: 'Kubernetes.', text: 'Ran 40 Kubernetes jobs.' },
};

test('each rule, failing alone, makes ok false', async () => {
  const { data } = await loadPersona('test/fixtures/persona/valid');
  const run = (patch: Partial<typeof passing>) => {
    const { text, job, sections } = { ...passing, ...patch };
    return validateDraft(
      {
        language: 'en',
        job,
        sections,
        links: [],
        bullets: [{ bulletId: 'acme-api', lang: 'en', text, claims: [] }],
      },
      data,
    );
  };
  expect(run({}).issues).toEqual([]);
  expect(Object.keys(trips)).toEqual(RULES.map((rule) => rule.id));
  for (const [id, patch] of Object.entries(trips)) {
    const result = run(patch);
    expect(result.ok).toBe(false);
    expect(result.issues.map((issue) => issue.rule)).toEqual([id]);
  }
});

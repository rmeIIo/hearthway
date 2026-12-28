import { beforeAll, expect, test } from 'vitest';
import { loadPersona, type PersonaData } from '../src/persona/index.js';
import { keywordGaps, keywords } from './keywords.js';
import type { ResumeDraft } from './types.js';

let persona: PersonaData;

beforeAll(async () => {
  ({ data: persona } = await loadPersona('test/fixtures/persona/valid'));
});

const draft = (job: string, text: string): ResumeDraft => ({
  language: 'en',
  job,
  sections: [],
  links: [],
  bullets: [{ bulletId: 'acme-api', lang: 'en', text, claims: [] }],
});
const messages = (job: string, text: string) =>
  keywords.check(draft(job, text), persona).map((issue) => issue.message);

const unproven = ['bullets.0.text has a job term without persona evidence'];

test('a term with evidence only in the skills passes', () => {
  const data = structuredClone(persona);
  data.skills.skills.push({ name: 'Kafka', level: 3, evidence: [] });
  expect(keywords.check(draft('Kafka.', 'Used Kafka.'), data)).toEqual([]);
});

test('a term without evidence fails, as a whole word only', () => {
  expect(messages('Kubernetes.', 'Ran KUBERNETES.')).toEqual(unproven);
  expect(messages('Java', 'Wrote JavaScript.')).toEqual([]);
});

test('an unconfirmed bullet is not evidence', () => {
  expect(messages('Mentored', 'Mentored 2.')).toEqual(unproven);
});

test('gaps list unused terms and whether there is evidence', () => {
  expect(
    keywordGaps(
      draft('The PostgreSQL, Kubernetes and TypeScript.', 'Used TypeScript.'),
      persona,
    ),
  ).toEqual([
    { term: 'postgresql', hasEvidence: true },
    { term: 'kubernetes', hasEvidence: false },
  ]);
});

test('only the 15 most frequent terms count', () => {
  const words = Array.from({ length: 16 }, (_, i) => `word${i}`);
  const gaps = keywordGaps(draft(`${words.join(' ')} word15`, 'Led.'), persona);
  expect(gaps.map(({ term }) => term)).toEqual([
    'word15',
    ...words.slice(0, 14),
  ]);
});

test('an empty job returns nothing', () => {
  expect(messages('', 'Ran Kubernetes.')).toEqual([]);
  expect(keywordGaps(draft('', 'Ran.'), persona)).toEqual([]);
});

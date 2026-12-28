import { beforeAll, expect, test } from 'vitest';
import { loadPersona, type PersonaData } from '../src/persona/index.js';
import { facts } from './facts.js';
import type { Claim } from './types.js';

let persona: PersonaData;

beforeAll(async () => {
  ({ data: persona } = await loadPersona('test/fixtures/persona/valid'));
});

const check = (text: string, claims: Claim[] = [], bulletId = 'acme-api') =>
  facts.check(
    {
      language: 'en',
      job: '',
      sections: [],
      links: [],
      bullets: [{ bulletId, lang: 'en', text, claims }],
    },
    persona,
  );
const messages = (...args: Parameters<typeof check>) =>
  check(...args).map((issue) => issue.message);

const badNumber = 'bullets.0.text has a number that is not the bullet metric';
const badYear = 'bullets.0.text has a year outside the experience period';

test('a valid draft passes', () => {
  expect(
    check('As Backend developer, cut response time by 40% since 2022.', [
      { kind: 'role', value: 'backend developer' },
      { kind: 'tech', value: 'typescript' },
    ]),
  ).toEqual([]);
});

test('an unknown bullet id fails', () => {
  expect(messages('Shipped.', [], 'nope')).toEqual([
    'bullets.0.bulletId is not in the persona',
  ]);
});

test('an unconfirmed bullet fails', () => {
  expect(messages('Mentored.', [], 'globex-draft')).toEqual([
    'bullets.0.bulletId is not confirmed',
  ]);
});

test('an invented role fails, as does one from another experience', () => {
  for (const value of ['CTO', 'Junior developer']) {
    expect(messages('Led.', [{ kind: 'role', value }])).toEqual([
      'bullets.0.claims.0.value is not a role in the persona',
    ]);
  }
});

test('a tech that is not in the skills fails', () => {
  expect(messages('Used it.', [{ kind: 'tech', value: 'Rust' }])).toEqual([
    'bullets.0.claims.0.value is not a tech in the persona',
  ]);
});

test('a number that is not the metric fails', () => {
  for (const text of ['Cut by 45%.', 'Cut by 40.5%.', 'Cut 4.0.0.']) {
    expect(messages(text)).toEqual([badNumber]);
  }
  expect(messages('Sent 3 emails.', [], 'acme-queue')).toEqual([badNumber]);
});

test('thousands separators and a decimal comma are understood', () => {
  const bullet = persona.experiences[0]!.bullets[0]!;
  const cases: [number, string[]][] = [
    [1200, ['1200', '1.200', '1,200', '1.200,0']],
    [1.5, ['1,5', '1.5']],
  ];
  for (const [metric, texts] of cases) {
    const data = structuredClone(persona);
    data.experiences[0]!.bullets[0] = { ...bullet, metric };
    for (const text of texts) {
      const draft = {
        language: 'pt' as const,
        job: '',
        sections: [],
        links: [],
        bullets: [
          { bulletId: bullet.id, lang: 'pt' as const, text, claims: [] },
        ],
      };
      expect(facts.check(draft, data)).toEqual([]);
    }
  }
});

test('a year outside the period fails, the boundary years pass', () => {
  expect(messages('Since 2021.')).toEqual([badYear]);
  expect(messages(`Until ${new Date().getFullYear() + 1}.`)).toEqual([badYear]);
  expect(check('From 2019 to 2022.', [], 'globex-reports')).toEqual([]);
  expect(messages('In 2023.', [], 'globex-reports')).toEqual([badYear]);
});

test('digits of a claimed skill name are not numbers', () => {
  const data = structuredClone(persona);
  data.skills.skills.push({ name: 'S3', level: 3, evidence: [] });
  const draft = {
    language: 'en' as const,
    job: '',
    sections: [],
    links: [],
    bullets: [
      {
        bulletId: 'acme-api',
        lang: 'en' as const,
        text: 'Stored files in S3.',
        claims: [{ kind: 'tech' as const, value: 'S3' }],
      },
    ],
  };
  expect(facts.check(draft, data)).toEqual([]);
});

test('a scaled number fails, even with `~`, units pass', () => {
  const scaled = 'bullets.0.text has a number with a scale suffix or word';
  const suffixes = ['k', 'K', 'M', 'B', ' mil', ' milhão', ' milhões'];
  suffixes.push(' bilhões', ' thousand', ' Million', ' billion', '-million');
  for (const suffix of suffixes) {
    for (const mark of ['', '~']) {
      expect(messages(`Served ${mark}40${suffix} users.`)).toEqual([scaled]);
    }
  }
  for (const unit of ['ms', ' MB', ' minutes', ' builds', ' kB']) {
    expect(messages(`Saved 40${unit}.`)).toEqual([]);
  }
});

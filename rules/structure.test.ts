import { afterEach, expect, test, vi } from 'vitest';
import type { PersonaData } from '../src/persona/index.js';
import { pageLimit, SECTION_ORDER, structure } from './structure.js';
import type { ResumeDraft } from './types.js';

afterEach(() => {
  vi.useRealTimers();
});

const messages = (patch: Partial<ResumeDraft>, text = 'Led 4 teams.') =>
  structure
    .check(
      {
        language: 'en',
        job: '',
        sections: [],
        links: [],
        bullets: [{ bulletId: 'acme-api', lang: 'en', text, claims: [] }],
        ...patch,
      },
      {} as PersonaData,
    )
    .map((issue) => issue.message);

test('sections must be an ordered subsequence', () => {
  expect(messages({ sections: SECTION_ORDER })).toEqual([]);
  expect(messages({ sections: ['header', 'skills'] })).toEqual([]);
  for (const sections of [
    ['skills', 'experience'],
    ['header', 'header'],
    ['header', 'hobbies'],
  ]) {
    expect(messages({ sections })).toEqual([
      'sections are not in the expected order',
    ]);
  }
});

test('4 links pass, 5 fail', () => {
  const link = { label: 'Site', url: 'https://example.com' };
  expect(messages({ links: Array(4).fill(link) })).toEqual([]);
  expect(messages({ links: Array(5).fill(link) })).toEqual([
    'links has too many entries',
  ]);
});

test('prohibited data words fail only as whole words', () => {
  for (const word of ['Age', 'estado civil', 'marital', 'CPF', 'RG:']) {
    expect(messages({}, `Listed ${word} 1.`)).toEqual([
      'bullets.0.text has prohibited personal data',
    ]);
  }
  expect(messages({}, 'Managed 4 pages in the organization.')).toEqual([]);
});

test('the page limit depends on the years since the earliest start', () => {
  const data = {
    experiences: [
      { period: { start: '2024-01', end: 'present' } },
      { period: { start: '2022-01', end: '2023-12' } },
    ],
  } as PersonaData;
  const fails = (pages: number) => pageLimit(pages, data).length === 1;

  vi.setSystemTime(new Date(2026, 11, 15)); // 4 years and 11 months
  expect([fails(1), fails(2)]).toEqual([false, true]);
  vi.setSystemTime(new Date(2027, 0, 15)); // 5 years
  expect([fails(2), fails(3)]).toEqual([false, true]);
});

test('order and links are style issues, prohibited data is not', () => {
  const link = { label: 'Site', url: 'https://example.com' };
  const issues = structure.check(
    {
      language: 'en',
      job: '',
      sections: ['skills', 'header'],
      links: Array(5).fill(link),
      bullets: [
        { bulletId: 'acme-api', lang: 'en', text: 'Listed CPF 1.', claims: [] },
      ],
    },
    {} as PersonaData,
  );
  expect(issues.map((issue) => issue.kind)).toEqual([
    'style',
    'style',
    undefined,
  ]);
});
